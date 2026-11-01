// Security-constrained economic dispatch, priced the way ERCOT prices it:
//   LMP_b = lambda - sum_k SF_bk * mu_k
//
// solveDay dispatches a run of hours as one linear program. Storage the program
// schedules is a set of variables coupling each hour to the next through its
// state of charge; storage injections given as data (`fixedNet`/`fixedHead`)
// are constants. solveHour is the one-hour case with all storage given.

import { solveLP, LP_OPTIMAL } from "./lp.js";
import {
  BUSES, LINES, GTCS, ASDC, AS_REQ, AS_STORAGE_CAP, SWCAP, LOW_CAP,
} from "./grid.js";

const NB = BUSES.length;
const NL = LINES.length;
const NG = GTCS.length;
const GAS_FUELS = new Set(["cc_a", "cc_b", "ct_a", "ct_b", "ct_c"]);
const ST = 4;   // variables per storage entity per hour: charge, discharge, state of charge, reserve headroom

/**
 * Build the static variable layout. `units` are dispatchable generation blocks;
 * nuclear is carried as a must-run injection instead.
 */
export function buildUnits(capacity, offer, ccSplit, ctSplit) {
  const units = [];
  for (let b = 0; b < NB; b++) {
    const cap = capacity[BUSES[b].id];
    const add = (fuel, mw, cost) => {
      if (mw > 0.5) units.push({ bus: b, fuel, mw, cost });
    };
    add("wind", cap.wind, offer.wind);
    add("solar", cap.solar, offer.solar);
    add("coal", cap.coal, offer.coal);
    add("cc_a", cap.cc * ccSplit, offer.cc_a);
    add("cc_b", cap.cc * (1 - ccSplit), offer.cc_b);
    add("ct_a", cap.ct * ctSplit[0], offer.ct_a);
    add("ct_b", cap.ct * ctSplit[1], offer.ct_b);
    add("ct_c", cap.ct * ctSplit[2], offer.ct_c);
  }
  return units;
}

export function makeLayout(units) {
  const gasBus = [];
  for (let b = 0; b < NB; b++) {
    const gas = units.filter((u) => u.bus === b && GAS_FUELS.has(u.fuel));
    if (gas.length) gasBus.push(b);
  }
  const nU = units.length;
  const off = {
    g: 0,
    rGas: nU,
    rStor: nU + gasBus.length,
    shed: nU + gasBus.length + NB,
    seg: nU + gasBus.length + 2 * NB,
  };
  return { units, gasBus, off, nVar: off.seg + ASDC.length };
}

/**
 * @param {object} ctx  { layout, sf, gsf }
 * @param {object} hour { avail: Float64Array(nUnits), load: Float64Array(NB),
 *                        mustRun: Float64Array(NB), storNet: Float64Array(NB),
 *                        storHead: Float64Array(NB) }
 */
export function solveHour(ctx, hour) {
  const day = solveDay(ctx, {
    avail: [hour.avail], load: [hour.load], mustRun: hour.mustRun,
    fixedNet: [hour.storNet], fixedHead: [hour.storHead], entities: [],
  });
  if (!day.ok) return { ok: false, status: day.status };
  return { ok: true, ...day.hours[0], cost: day.cost };
}

/**
 * @param {object} ctx
 * @param {object} day  { avail: [T][nUnits], load: [T][NB], mustRun: [NB],
 *   fixedNet?: [T][NB], fixedHead?: [T][NB], roundTrip?,
 *   entities: [{ bus, power, energy, chCost: [T], disCost: [T] }] }
 *   Each entity runs a cyclic day: it ends at the state of charge it began at.
 *   chCost/disCost are $/MWh on top of the price it is paid.
 */
export function solveDay(ctx, day) {
  const { layout, sf, gsf } = ctx;
  const { units, gasBus, off } = layout;
  const nU = units.length;
  const T = day.load.length;
  const ents = day.entities;
  const eff = Math.sqrt(day.roundTrip ?? 1);
  const per = layout.nVar + ST * ents.length;
  const V = (t, j) => t * per + j;
  const E = (t, e, k) => t * per + layout.nVar + ST * e + k;   // k: 0 ch, 1 dis, 2 soc, 3 head

  const cost = new Float64Array(T * per);
  const upper = new Float64Array(T * per).fill(Infinity);
  const rows = [];
  const ix = [];   // per hour: row indices for reading prices back
  const border = [];
  const row = (idx, val, lo, hi) => { rows.push({ idx, val, lo, hi }); return rows.length - 1; };

  for (let t = 0; t < T; t++) {
    const avail = day.avail[t], load = day.load[t];
    const fixedNet = day.fixedNet ? day.fixedNet[t] : new Float64Array(NB);
    const fixedHead = day.fixedHead ? day.fixedHead[t] : new Float64Array(NB);
    for (let u = 0; u < nU; u++) { cost[V(t, off.g + u)] = units[u].cost; upper[V(t, off.g + u)] = Math.max(0, avail[u]); }
    for (let b = 0; b < NB; b++) { cost[V(t, off.shed + b)] = SWCAP; upper[V(t, off.shed + b)] = load[b]; }
    for (let s = 0; s < ASDC.length; s++) { cost[V(t, off.seg + s)] = ASDC[s].price; upper[V(t, off.seg + s)] = ASDC[s].width; }
    ents.forEach((en, e) => {
      cost[E(t, e, 0)] = en.chCost[t];
      cost[E(t, e, 1)] = en.disCost[t];
      upper[E(t, e, 0)] = en.power;
      upper[E(t, e, 1)] = en.power;
      upper[E(t, e, 2)] = en.energy;
      upper[E(t, e, 3)] = 2 * en.power;
    });

    // konst_b is everything injected at b that the program is not choosing.
    const konst = new Float64Array(NB);
    for (let b = 0; b < NB; b++) konst[b] = day.mustRun[b] + fixedNet[b] - load[b];

    // Rows that read this hour's state of charge come first and the rows that
    // write the next hour's come last, so the coupling stays inside the band.
    // A battery can offer reserve by stopping a charge as well as by
    // discharging further, so headroom runs to twice its rating - but only as
    // far as the charge in the cell can sustain it.
    ents.forEach((_, e) => row([E(t, e, 3), E(t, e, 2)], [1, -1], -Infinity, 0));

    // Energy balance, then the network rows: a unit, a shed block or a battery
    // at bus b loads each constraint by its shift factor.
    const inj = (coefOf) => {
      const idx = [], val = [];
      for (let u = 0; u < nU; u++) { idx.push(V(t, off.g + u)); val.push(coefOf(units[u].bus)); }
      for (let b = 0; b < NB; b++) { idx.push(V(t, off.shed + b)); val.push(coefOf(b)); }
      ents.forEach((en, e) => {
        idx.push(E(t, e, 1), E(t, e, 0));
        val.push(coefOf(en.bus), -coefOf(en.bus));
      });
      return [idx, val];
    };
    const at = {};
    {
      let rhs = 0;
      for (let b = 0; b < NB; b++) rhs -= konst[b];
      at.energy = row(...inj(() => 1), rhs, rhs);
    }
    at.line = [];
    for (let l = 0; l < NL; l++) {
      let K = 0;
      for (let b = 0; b < NB; b++) K += sf[l][b] * konst[b];
      at.line.push(row(...inj((b) => sf[l][b]), -LINES[l].limit - K, LINES[l].limit - K));
    }
    at.gtc = [];
    for (let g = 0; g < NG; g++) {
      let K = 0;
      for (let b = 0; b < NB; b++) K += gsf[g][b] * konst[b];
      at.gtc.push(row(...inj((b) => gsf[g][b]), -Infinity, GTCS[g].limit - K));
    }

    // Reserve balance against the ASDC, with duration-limited resources capped
    // at their share of it.
    {
      const idx = [];
      gasBus.forEach((_, k) => idx.push(V(t, off.rGas + k)));
      for (let b = 0; b < NB; b++) idx.push(V(t, off.rStor + b));
      for (let s = 0; s < ASDC.length; s++) idx.push(V(t, off.seg + s));
      at.reserve = row(idx, idx.map(() => 1), AS_REQ, AS_REQ);
      const st = Array.from({ length: NB }, (_, b) => V(t, off.rStor + b));
      row(st, st.map(() => 1), -Infinity, AS_STORAGE_CAP * AS_REQ);
    }
    // Gas headroom: energy plus reserve cannot exceed installed gas.
    gasBus.forEach((b, k) => {
      const idx = [V(t, off.rGas + k)];
      let capMW = 0;
      for (let u = 0; u < nU; u++) {
        if (units[u].bus === b && GAS_FUELS.has(units[u].fuel)) { idx.push(V(t, off.g + u)); capMW += avail[u]; }
      }
      row(idx, idx.map(() => 1), -Infinity, capMW);
    });
    // Storage reserve at a bus is what its batteries leave of their headroom.
    for (let b = 0; b < NB; b++) {
      const idx = [V(t, off.rStor + b)], val = [1];
      ents.forEach((en, e) => { if (en.bus === b) { idx.push(E(t, e, 3)); val.push(-1); } });
      row(idx, val, -Infinity, fixedHead[b]);
    }
    ents.forEach((en, e) => row([E(t, e, 3), E(t, e, 1), E(t, e, 0)], [1, 1, -1], -Infinity, en.power));
    ents.forEach((_, e) => {
      const r = row([E((t + 1) % T, e, 2), E(t, e, 2), E(t, e, 0), E(t, e, 1)], [1, -1, -eff, 1 / eff], 0, 0);
      if (t === T - 1 && T > 1) border.push(r);
    });
    ix.push({ ...at, konst });
  }

  const res = solveLP({ cost, upper, rows, border });
  if (res.status !== LP_OPTIMAL) return { ok: false, status: res.status, iters: res.iters };
  const { x, y, upperDual } = res;

  const hours = ix.map((at, t) => {
    const lambda = y[at.energy];
    const mu = Float64Array.from(at.line, (r) => -y[r]);
    const muG = Float64Array.from(at.gtc, (r) => -y[r]);
    const lmp = new Float64Array(NB);
    const congestion = new Float64Array(NB);
    for (let b = 0; b < NB; b++) {
      let c = 0;
      for (let l = 0; l < NL; l++) c -= sf[l][b] * mu[l];
      for (let g = 0; g < NG; g++) c -= gsf[g][b] * muG[g];
      congestion[b] = c;
      lmp[b] = clamp(lambda + c - upperDual[V(t, off.shed + b)], LOW_CAP, SWCAP);
    }

    const gen = new Float64Array(nU);
    for (let u = 0; u < nU; u++) gen[u] = x[V(t, off.g + u)];
    const shed = new Float64Array(NB);
    for (let b = 0; b < NB; b++) shed[b] = x[V(t, off.shed + b)];
    const netInj = new Float64Array(NB);
    for (let u = 0; u < nU; u++) netInj[units[u].bus] += gen[u];
    for (let b = 0; b < NB; b++) netInj[b] += shed[b] + at.konst[b];
    ents.forEach((en, e) => { netInj[en.bus] += x[E(t, e, 1)] - x[E(t, e, 0)]; });
    const flow = new Float64Array(NL);
    for (let l = 0; l < NL; l++) for (let b = 0; b < NB; b++) flow[l] += sf[l][b] * netInj[b];
    const gtcFlow = new Float64Array(NG);
    for (let g = 0; g < NG; g++) for (let b = 0; b < NB; b++) gtcFlow[g] += gsf[g][b] * netInj[b];

    let reserveProcured = 0;
    gasBus.forEach((_, k) => { reserveProcured += x[V(t, off.rGas + k)]; });
    for (let b = 0; b < NB; b++) reserveProcured += x[V(t, off.rStor + b)];
    let curtailed = 0;
    for (let u = 0; u < nU; u++) {
      if (units[u].fuel === "wind" || units[u].fuel === "solar") curtailed += day.avail[t][u] - gen[u];
    }
    return {
      lambda, lmp, congestion, mu, muG, flow, gtcFlow,
      gen, shed, netInj, reservePrice: y[at.reserve], reserveProcured, curtailed,
    };
  });

  const schedule = (k) => ents.map((_, e) => Float64Array.from({ length: T }, (_, t) => x[E(t, e, k)]));
  return {
    ok: true, status: res.status, iters: res.iters, cost: res.obj,
    hours, ch: schedule(0), dis: schedule(1), soc: schedule(2),
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
