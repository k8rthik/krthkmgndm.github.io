// Primal-dual interior-point method (Mehrotra predictor-corrector) for
//
//   min c'x   s.t.   lo_i <= a_i'x <= hi_i  for every row,   0 <= x <= upper
//
// Rows are sparse. A row with lo === hi is an equality; either side may be
// infinite. Each inequality gets a slack, so internally every row is A x = b.
//
// The normal equations A D A' are factored as a banded matrix plus a dense
// border: a day of hours coupled only to their neighbours (and the last hour to
// the first) is a band with a few border rows, and costs O(m w^2) instead of
// O(m^3). `border` names the rows that close such a cycle.
//
// Returns { status, obj, x, y, upperDual, iters }. y[i] = d(obj)/d(row i),
// moving both of its bounds together; upperDual[j] = -d(obj)/d(upper[j]).

export const LP_OPTIMAL = "optimal";
const LP_ITERATION_LIMIT = "iteration limit";

const TOL = 1e-10;
const MAX_ITER = 100;
const STEP = 0.995;   // fraction of the way to the boundary each step may go

export function solveLP({ cost, upper, rows, border = [] }) {
  const n0 = cost.length;
  const m = rows.length;

  // Columns: structural variables (fixed-at-zero ones dropped), then one slack
  // per inequality row.
  const keep = [];
  for (let j = 0; j < n0; j++) if (!(upper && upper[j] <= 1e-12)) keep.push(j);
  const colOf = new Int32Array(n0).fill(-1);
  keep.forEach((j, q) => { colOf[j] = q; });
  const lists = keep.map(() => []);
  const c = keep.map((j) => cost[j]);
  const u = keep.map((j) => (upper ? upper[j] : Infinity));
  const b = new Float64Array(m);
  rows.forEach((r, i) => {
    for (let q = 0; q < r.idx.length; q++) {
      const col = colOf[r.idx[q]];
      if (col >= 0 && r.val[q] !== 0) lists[col].push(i, r.val[q]);
    }
    if (r.lo === r.hi) { b[i] = r.hi; return; }
    if (Number.isFinite(r.hi)) {
      b[i] = r.hi;                               // a'x + s = hi, s in [0, hi - lo]
      lists.push([i, 1]);
      u.push(Number.isFinite(r.lo) ? r.hi - r.lo : Infinity);
    } else {
      b[i] = r.lo;                               // a'x - s = lo, s >= 0
      lists.push([i, -1]);
      u.push(Infinity);
    }
    c.push(0);
  });
  const n = lists.length;
  const colRow = lists.map((l) => Int32Array.from(l.filter((_, k) => k % 2 === 0)));
  const colVal = lists.map((l) => Float64Array.from(l.filter((_, k) => k % 2 === 1)));
  const hasU = Uint8Array.from(u, (v) => (Number.isFinite(v) ? 1 : 0));

  const normal = normalEquations(m, n, colRow, colVal, border);
  const Ax = (x) => {
    const out = new Float64Array(m);
    for (let j = 0; j < n; j++) {
      const xj = x[j];
      if (xj === 0) continue;
      const rr = colRow[j], vv = colVal[j];
      for (let q = 0; q < rr.length; q++) out[rr[q]] += vv[q] * xj;
    }
    return out;
  };
  const ATy = (y) => {
    const out = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      const rr = colRow[j], vv = colVal[j];
      let s = 0;
      for (let q = 0; q < rr.length; q++) s += vv[q] * y[rr[q]];
      out[j] = s;
    }
    return out;
  };

  // Starting point: bounded variables mid-range, the rest at a scale set by b;
  // duals at a scale set by c.
  let bMax = 1, cMax = 1, bNorm = 0, cNorm = 0;
  for (let i = 0; i < m; i++) { bMax = Math.max(bMax, Math.abs(b[i])); bNorm += b[i] * b[i]; }
  for (let j = 0; j < n; j++) { cMax = Math.max(cMax, Math.abs(c[j])); cNorm += c[j] * c[j]; }
  bNorm = Math.sqrt(bNorm);
  cNorm = Math.sqrt(cNorm);
  const x = new Float64Array(n), w = new Float64Array(n), z = new Float64Array(n), v = new Float64Array(n);
  const y = new Float64Array(m);
  let nComp = 0;
  for (let j = 0; j < n; j++) {
    x[j] = hasU[j] ? u[j] / 2 : bMax / 100;
    w[j] = hasU[j] ? u[j] - x[j] : 0;
    z[j] = cMax / 10;
    v[j] = hasU[j] ? z[j] : 0;
    nComp += 1 + hasU[j];
  }

  const theta = new Float64Array(n);
  const rd = new Float64Array(n), ru = new Float64Array(n);
  let status = LP_ITERATION_LIMIT, iters = 0;
  for (; iters < MAX_ITER; iters++) {
    const rp = Ax(x);
    let rpNorm = 0;
    for (let i = 0; i < m; i++) { rp[i] = b[i] - rp[i]; rpNorm += rp[i] * rp[i]; }
    const aty = ATy(y);
    let rdNorm = 0, gap = 0, pobj = 0;
    for (let j = 0; j < n; j++) {
      rd[j] = c[j] - aty[j] - z[j] + v[j];
      rdNorm += rd[j] * rd[j];
      gap += x[j] * z[j];
      if (hasU[j]) { ru[j] = u[j] - x[j] - w[j]; gap += w[j] * v[j]; }
      pobj += c[j] * x[j];
    }
    if (Math.sqrt(rpNorm) / (1 + bNorm) < TOL && Math.sqrt(rdNorm) / (1 + cNorm) < TOL &&
        gap / (1 + Math.abs(pobj)) < TOL) {
      status = LP_OPTIMAL;
      break;
    }
    for (let j = 0; j < n; j++) theta[j] = 1 / (z[j] / x[j] + (hasU[j] ? v[j] / w[j] : 0));
    normal.factor(theta);

    // Newton direction for complementarity targets rxz (x z) and rwv (w v).
    const direction = (rxz, rwv) => {
      const r = new Float64Array(n);
      for (let j = 0; j < n; j++) {
        r[j] = rd[j] - rxz[j] / x[j] + (hasU[j] ? (rwv[j] - v[j] * ru[j]) / w[j] : 0);
        r[j] *= theta[j];
      }
      const rhs = Ax(r);
      for (let i = 0; i < m; i++) rhs[i] += rp[i];
      const dy = normal.solve(rhs);
      const atdy = ATy(dy);
      const dx = new Float64Array(n), dz = new Float64Array(n);
      const dw = new Float64Array(n), dv = new Float64Array(n);
      for (let j = 0; j < n; j++) {
        dx[j] = theta[j] * atdy[j] - r[j];
        dz[j] = (rxz[j] - z[j] * dx[j]) / x[j];
        if (hasU[j]) { dw[j] = ru[j] - dx[j]; dv[j] = (rwv[j] - v[j] * dw[j]) / w[j]; }
      }
      return { dx, dy, dz, dw, dv };
    };
    const longest = (d) => {
      let ap = 1, ad = 1;
      for (let j = 0; j < n; j++) {
        if (d.dx[j] < 0) ap = Math.min(ap, -x[j] / d.dx[j]);
        if (d.dz[j] < 0) ad = Math.min(ad, -z[j] / d.dz[j]);
        if (hasU[j]) {
          if (d.dw[j] < 0) ap = Math.min(ap, -w[j] / d.dw[j]);
          if (d.dv[j] < 0) ad = Math.min(ad, -v[j] / d.dv[j]);
        }
      }
      return [ap, ad];
    };

    const rxz = new Float64Array(n), rwv = new Float64Array(n);
    for (let j = 0; j < n; j++) { rxz[j] = -x[j] * z[j]; if (hasU[j]) rwv[j] = -w[j] * v[j]; }
    const aff = direction(rxz, rwv);
    const [apA, adA] = longest(aff);
    let gapAff = 0;
    for (let j = 0; j < n; j++) {
      gapAff += (x[j] + apA * aff.dx[j]) * (z[j] + adA * aff.dz[j]);
      if (hasU[j]) gapAff += (w[j] + apA * aff.dw[j]) * (v[j] + adA * aff.dv[j]);
    }
    const sigmaMu = Math.pow(gapAff / gap, 3) * (gap / nComp);
    for (let j = 0; j < n; j++) {
      rxz[j] = sigmaMu - x[j] * z[j] - aff.dx[j] * aff.dz[j];
      if (hasU[j]) rwv[j] = sigmaMu - w[j] * v[j] - aff.dw[j] * aff.dv[j];
    }
    const d = direction(rxz, rwv);
    const [ap, ad] = longest(d).map((a) => a * STEP);
    for (let j = 0; j < n; j++) {
      x[j] += ap * d.dx[j];
      z[j] += ad * d.dz[j];
      if (hasU[j]) { w[j] += ap * d.dw[j]; v[j] += ad * d.dv[j]; }
    }
    for (let i = 0; i < m; i++) y[i] += ad * d.dy[i];
  }

  const xOut = new Float64Array(n0), upperDual = new Float64Array(n0);
  keep.forEach((j, q) => { xOut[j] = x[q]; upperDual[j] = v[q]; });
  let obj = 0;
  for (let j = 0; j < n0; j++) obj += cost[j] * xOut[j];
  return { status, obj, x: xOut, y, upperDual, iters };
}

/**
 * A D A' for a fixed sparsity pattern, factored by Cholesky over the interior
 * rows plus a dense border. Interior row i is stored from its first nonzero
 * column, first[i]; Cholesky never fills outside that skyline, so a row that
 * only couples to its neighbours costs nothing for the rows above them.
 *
 * With K = L L' over the interior and B the interior-border block, the
 * border's Schur complement is C - F'F with F = L^-1 B, so only forward solves
 * of B are needed.
 */
function normalEquations(m, n, colRow, colVal, border) {
  const isBorder = new Uint8Array(m);
  for (const r of border) isBorder[r] = 1;
  const pos = new Int32Array(m);
  let mI = 0;
  for (let i = 0; i < m; i++) if (!isBorder[i]) pos[i] = mI++;
  for (let i = 0, k = mI; i < m; i++) if (isBorder[i]) pos[i] = k++;
  const nb = m - mI;

  const colPos = colRow.map((rr) => Int32Array.from(rr, (r) => pos[r]));
  const first = Int32Array.from({ length: mI }, (_, i) => i);
  for (const pp of colPos) {
    let lo = Infinity;
    for (const p of pp) if (p < mI && p < lo) lo = p;
    for (const p of pp) if (p < mI && lo < first[p]) first[p] = lo;
  }
  let w = 0;
  for (let i = 0; i < mI; i++) w = Math.max(w, i - first[i]);
  // Row i holds columns first[i]..i at L[i*W + (k - i + w)], so every inner
  // loop below walks memory forwards.
  const W = w + 1;
  const base = Int32Array.from({ length: mI }, (_, i) => i * W - i + w);
  const L = new Float64Array(mI * W);
  const F = new Float64Array(nb * mI);     // border column a at F[a*mI ...]
  const S = new Float64Array(nb * nb);     // border Schur complement, then its factor

  // A tiny pivot means a row whose every column has hit a bound; treating it as
  // infinitely stiff drops it from the step, the usual IPM remedy.
  const pivot = (s, floor) => (s > floor ? Math.sqrt(s) : 1e32);

  function forward(r, off) {
    for (let i = 0; i < mI; i++) {
      const bi = base[i];
      let s = r[off + i];
      for (let k = first[i]; k < i; k++) s -= L[bi + k] * r[off + k];
      r[off + i] = s / L[bi + i];
    }
  }
  function backward(r) {
    for (let i = mI - 1; i >= 0; i--) {
      const bi = base[i];
      const xi = (r[i] /= L[bi + i]);
      for (let k = first[i]; k < i; k++) r[k] -= L[bi + k] * xi;
    }
  }

  function factor(theta) {
    L.fill(0);
    F.fill(0);
    S.fill(0);
    for (let j = 0; j < n; j++) {
      const pp = colPos[j], vv = colVal[j], t = theta[j];
      for (let p = 0; p < pp.length; p++) {
        const a = pp[p], ta = vv[p] * t;
        for (let q = 0; q < pp.length; q++) {
          const bq = pp[q], val = ta * vv[q];
          if (a < mI) {
            if (bq < mI) { if (bq <= a) L[base[a] + bq] += val; }
            else F[(bq - mI) * mI + a] += val;
          } else if (bq >= mI && bq <= a) S[(a - mI) * nb + (bq - mI)] += val;
        }
      }
    }
    let diag = 1;
    for (let i = 0; i < mI; i++) diag = Math.max(diag, L[base[i] + i]);
    const floor = 1e-30 * diag;
    for (let i = 0; i < mI; i++) {
      const bi = base[i], fi = first[i];
      for (let k = fi; k <= i; k++) {
        const bk = base[k];
        let s = L[bi + k];
        for (let l = Math.max(fi, first[k]); l < k; l++) s -= L[bi + l] * L[bk + l];
        L[bi + k] = k < i ? s / L[bk + k] : pivot(s, floor);
      }
    }
    if (nb === 0) return;
    for (let a = 0; a < nb; a++) forward(F, a * mI);
    for (let a = 0; a < nb; a++) {
      for (let c = 0; c <= a; c++) {
        let s = S[a * nb + c];
        for (let i = 0; i < mI; i++) s -= F[a * mI + i] * F[c * mI + i];
        S[a * nb + c] = s;
      }
    }
    for (let i = 0; i < nb; i++) {
      for (let k = 0; k <= i; k++) {
        let s = S[i * nb + k];
        for (let l = 0; l < k; l++) s -= S[i * nb + l] * S[k * nb + l];
        S[i * nb + k] = k < i ? s / S[k * nb + k] : pivot(s, floor);
      }
    }
  }

  function solve(rhs) {
    const r = new Float64Array(m);
    for (let i = 0; i < m; i++) r[pos[i]] = rhs[i];
    forward(r, 0);
    if (nb > 0) {
      const zb = r.subarray(mI);
      for (let a = 0; a < nb; a++) {
        let s = zb[a];
        for (let i = 0; i < mI; i++) s -= F[a * mI + i] * r[i];
        zb[a] = s;
      }
      for (let i = 0; i < nb; i++) {
        let s = zb[i];
        for (let l = 0; l < i; l++) s -= S[i * nb + l] * zb[l];
        zb[i] = s / S[i * nb + i];
      }
      for (let i = nb - 1; i >= 0; i--) {
        let s = zb[i];
        for (let l = i + 1; l < nb; l++) s -= S[l * nb + i] * zb[l];
        zb[i] = s / S[i * nb + i];
      }
      for (let a = 0; a < nb; a++) {
        const za = zb[a];
        for (let i = 0; i < mI; i++) r[i] -= F[a * mI + i] * za;
      }
    }
    backward(r);
    const out = new Float64Array(m);
    for (let i = 0; i < m; i++) out[i] = r[pos[i]];
    return out;
  }

  return { factor, solve };
}
