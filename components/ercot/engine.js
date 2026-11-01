// The market equilibrium. Price-taking storage and a cost-minimising dispatch
// clear at the optimum of one linear program over the whole day, so the day is
// solved as that program and its duals are the prices.

import {
  BUSES, ZONES, LINES, GTCS, CAPACITY, OFFER, CC_SPLIT, CT_SPLIT,
  shiftFactors, gtcShiftFactors,
} from "./grid.js";
import { DAYS } from "./days.js";
import { buildUnits, makeLayout, solveDay } from "./sced.js";
import { arbitrage } from "./storage.js";
import { invert } from "./linalg.js";

const NB = BUSES.length;
const NL = LINES.length;
const T = 24;

export const SF = shiftFactors();
export const GSF = gtcShiftFactors(SF);

const UNITS = buildUnits(CAPACITY, OFFER, CC_SPLIT, CT_SPLIT);
const LAYOUT = makeLayout(UNITS);

export const DEFAULTS = {
  day: "spring",
  homes: 0,
  kwhPerHome: 25,          // Base Power Gen 1: 11.4 kW / 25 kWh
  kwPerHome: 11.4,
  backupReserve: 0.20,     // share of usable energy held back for outages
  signal: "zonal",         // "zonal" = settled at the Load Zone price; "nodal" = at the bus LMP
  repOnly: true,           // deploy only where a retail electric provider may sell
  gridStorageHours: 2.0,
  roundTrip: 0.86,
  degCost: 4,              // $/MWh of throughput
};

/** Per-bus hourly load: the system shape, flattened at industrial buses. */
function busLoads(day) {
  const shape = DAYS[day].load;
  const peak = DAYS[day].peakLoad;
  const mean = shape.reduce((a, b) => a + b, 0) / T;
  const load = Array.from({ length: T }, () => new Float64Array(NB));
  for (let t = 0; t < T; t++) {
    let raw = 0;
    const tmp = new Float64Array(NB);
    for (let b = 0; b < NB; b++) {
      const ind = BUSES[b].industrial;
      tmp[b] = BUSES[b].loadShare * ((1 - ind) * shape[t] + ind * mean);
      raw += tmp[b];
    }
    const scale = (shape[t] / raw) * peak;
    for (let b = 0; b < NB; b++) load[t][b] = tmp[b] * scale;
  }
  return load;
}

/** Hourly availability of every dispatchable unit. */
function availability(day) {
  const d = DAYS[day];
  const avail = Array.from({ length: T }, () => new Float64Array(UNITS.length));
  for (let t = 0; t < T; t++) {
    for (let u = 0; u < UNITS.length; u++) {
      const un = UNITS[u];
      const bus = BUSES[un.bus];
      let f;
      if (un.fuel === "wind") f = bus.windShape === "west" ? d.windWest[t] : d.windCoast[t];
      else if (un.fuel === "solar") f = d.solar[t];
      else f = d.thermalDerate;
      avail[t][u] = un.mw * f;
    }
  }
  return avail;
}

// Fleet-wide nuclear availability. Nuclear is must-run at this factor on every
// day: it does not take the day's thermalDerate, which models ambient and fuel
// outages on the gas and coal fleet.
export const NUCLEAR_AVAILABILITY = 0.95;

/** Must-run injection at each bus, MW: its nuclear at fleet availability. */
export function mustRun() {
  const m = new Float64Array(NB);
  for (let b = 0; b < NB; b++) m[b] = CAPACITY[BUSES[b].id].nuclear * NUCLEAR_AVAILABILITY;
  return m;
}

// Zonal settlement. A fleet paid its Load Zone price is answering a price it
// does not set at its own bus, which no single program can express, so the day
// is re-solved with the fleet facing that price until it stops moving.
// ZONAL_TOL is the largest gap, $/MWh, between the zonal price the fleet was
// solved against and the one the solve produced that counts as settled;
// ZONAL_PASSES caps the work.
export const ZONAL_TOL = 0.01;
export const ZONAL_PASSES = 20;
// Each pass is a fixed-point step, and a large fleet contracts slowly (the gap
// falls by about a third a pass at 8M homes), so passes are mixed by Anderson
// acceleration over the last ANDERSON_DEPTH of them. A pass that fails to
// shrink the gap returns to the best pass so far and steps from it by half as
// much; once that step is below MIN_STEP the price is not going to settle.
const ANDERSON_DEPTH = 3;
const MIN_STEP = 1 / 16;

/**
 * The marginal $/kW-day the siting table shows: valued at the price the fleet
 * is settled against, so it follows the "settled at" control.
 */
export function siteValues(run) {
  return run.opts.signal === "zonal" ? run.marginalZonal : run.marginal;
}

/** Share of the residential fleet that lands at each bus. */
export function fleetWeights(repOnly) {
  const w = BUSES.map((b) => b.loadShare * b.resiShare * (repOnly ? b.repShare : 1));
  const s = w.reduce((a, c) => a + c, 0);
  return w.map((v) => v / s);
}

export function simulate(optsIn) {
  const o = { ...DEFAULTS, ...optsIn };
  const load = busLoads(o.day);
  const avail = availability(o.day);
  const must = mustRun();
  const ctx = { layout: LAYOUT, sf: SF, gsf: GSF };

  const weights = fleetWeights(o.repOnly);
  const entities = [];
  for (let b = 0; b < NB; b++) {
    const gp = CAPACITY[BUSES[b].id].bess;
    entities.push({ bus: b, cls: "grid", power: gp, energy: gp * o.gridStorageHours });
    const homes = o.homes * weights[b];
    entities.push({
      bus: b, cls: "resi", homes,
      power: (homes * o.kwPerHome) / 1000,
      energy: (homes * o.kwhPerHome * (1 - o.backupReserve)) / 1000,
    });
  }
  const active = entities.filter((e) => e.power > 0 && e.energy > 0);
  const zonal = active.map((e) => e.cls === "resi" && o.signal === "zonal");

  // wedge[i]: what entity i is paid on top of its bus LMP, hour by hour, or
  // null when it is paid its LMP
  const solveAt = (wedge) => solveDay(ctx, {
    load, avail, mustRun: must, roundTrip: o.roundTrip,
    entities: active.map((e, i) => {
      const w = wedge ? wedge[i] : null;
      return {
        bus: e.bus, power: e.power, energy: e.energy,
        chCost: Float64Array.from({ length: T }, (_, t) => o.degCost + (w ? w[t] : 0)),
        disCost: Float64Array.from({ length: T }, (_, t) => o.degCost - (w ? w[t] : 0)),
      };
    }),
  });
  const settled = zonal.some(Boolean)
    ? settleZonal(solveAt, active, zonal, load)
    : { day: solveAt(null), passes: 1, gap: 0 };
  const { day } = settled;
  if (!day || !day.ok) return null;

  const sched = (k) => entities.map((e) => {
    const i = active.indexOf(e);
    return i < 0 ? new Float64Array(T) : day[k][i];
  });
  const meta = {
    converged: day.status === "optimal" && settled.gap < ZONAL_TOL,
    iters: settled.iters ?? day.iters,
    passes: settled.passes,
    zonalGap: settled.gap,
  };
  return pack(o, entities, sched("ch"), sched("dis"), day.hours, load, zonePrices(day.hours, load), meta);
}

/**
 * Re-solve until every zonally settled entity was solved against the zonal
 * price its solve produced. The first pass pays it its own bus LMP.
 */
function settleZonal(solveAt, active, zonal, load) {
  const idx = active.map((_, i) => i).filter((i) => zonal[i]);
  const n = idx.length * T;
  const toWedge = (x) => active.map((_, i) => {
    const k = idx.indexOf(i);
    return k < 0 ? null : x.subarray(k * T, (k + 1) * T);
  });
  const targetOf = (day) => {
    const zp = zonePrices(day.hours, load);
    const g = new Float64Array(n);
    idx.forEach((i, k) => {
      const e = active[i];
      for (let t = 0; t < T; t++) g[k * T + t] = zp[BUSES[e.bus].zone][t] - day.hours[t].lmp[e.bus];
    });
    return g;
  };

  let x = new Float64Array(n);
  let hist = [];   // { x, f } of recent passes
  let best = null, iters = 0, passes = 0, beta = 1;
  while (passes < ZONAL_PASSES) {
    const day = solveAt(toWedge(x));
    passes += 1;
    if (!day.ok) return { day, passes, gap: Infinity, iters };
    iters += day.iters;
    const f = targetOf(day).map((g, j) => g - x[j]);
    const gap = f.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    if (gap < ZONAL_TOL) return { day, passes, gap, iters };
    if (!best || gap < best.gap) {
      best = { x, f, gap, day };
      hist.push({ x, f });
      if (hist.length > ANDERSON_DEPTH + 1) hist.shift();
    } else {
      beta /= 2;
      if (beta < MIN_STEP) break;
      hist = [{ x: best.x, f: best.f }];
    }
    x = andersonStep(hist, beta);
  }
  return { day: best.day, passes, gap: best.gap, iters };
}

// Type-II Anderson mixing: the next point is the relaxed fixed-point step from
// the combination of recent passes whose residual is smallest.
function andersonStep(hist, beta) {
  const { x, f } = hist[hist.length - 1];
  const n = x.length;
  const mk = hist.length - 1;
  const next = Float64Array.from(x, (v, j) => v + beta * f[j]);
  if (mk === 0) return next;
  const dF = [], dX = [];
  for (let k = 0; k < mk; k++) {
    dF.push(Float64Array.from(hist[k + 1].f, (v, j) => v - hist[k].f[j]));
    dX.push(Float64Array.from(hist[k + 1].x, (v, j) => v - hist[k].x[j]));
  }
  const M = dF.map((a) => dF.map((b) => a.reduce((s, v, j) => s + v * b[j], 0)));
  const scale = M.reduce((s, r, k) => s + r[k], 0) / mk;
  M.forEach((r, k) => { r[k] += 1e-10 * scale + 1e-300; });
  const rhs = dF.map((a) => a.reduce((s, v, j) => s + v * f[j], 0));
  const Minv = invert(M);
  const gamma = Minv.map((r) => r.reduce((s, v, k) => s + v * rhs[k], 0));
  for (let k = 0; k < mk; k++) {
    for (let j = 0; j < n; j++) next[j] -= gamma[k] * (dX[k][j] + beta * dF[k][j]);
  }
  return next;
}

function zonePrices(hours, load) {
  const zp = {};
  for (const z of ZONES) {
    zp[z] = new Float64Array(T);
    for (let t = 0; t < T; t++) {
      let num = 0, den = 0;
      for (let b = 0; b < NB; b++) {
        if (BUSES[b].zone !== z) continue;
        num += hours[t].lmp[b] * load[t][b];
        den += load[t][b];
      }
      zp[z][t] = num / den;
    }
  }
  return zp;
}

function pack(o, entities, ch, dis, hours, load, zp, meta) {
  const lmp = Array.from({ length: NB }, (_, b) => Float64Array.from(hours.map((h) => h.lmp[b])));
  const cong = Array.from({ length: NB }, (_, b) => Float64Array.from(hours.map((h) => h.congestion[b])));
  const lambda = Float64Array.from(hours.map((h) => h.lambda));
  const curtail = Float64Array.from(hours.map((h) => h.curtailed));
  const shed = Float64Array.from(hours.map((h) => h.shed.reduce((a, c) => a + c, 0)));

  // Binding constraints, hour by hour.
  const binding = hours.map((h) => {
    const list = [];
    for (let l = 0; l < NL; l++) if (h.mu[l] > 0.01) list.push({ kind: "line", id: LINES[l].id, mu: h.mu[l], flow: h.flow[l], limit: LINES[l].limit });
    for (let g = 0; g < GTCS.length; g++) if (h.muG[g] > 0.01) list.push({ kind: "gtc", id: GTCS[g].id, mu: h.muG[g], flow: h.gtcFlow[g], limit: GTCS[g].limit });
    return list.sort((a, b) => b.mu - a.mu);
  });

  // Marginal value of the next increment of storage, per bus, at the settled
  // prices. A marginal unit does not move price, so this is its arbitrage value.
  const hoursPerMW = o.kwhPerHome / o.kwPerHome;
  const usable = hoursPerMW * (1 - o.backupReserve);
  const marginal = new Float64Array(NB);
  const marginalZonal = new Float64Array(NB);
  for (let b = 0; b < NB; b++) {
    const pn = Float64Array.from(hours.map((h) => h.lmp[b]));
    marginal[b] = arbitrage(pn, 1, usable, o.roundTrip, o.degCost).value / 1000;   // $/kW-day
    const pz = zp[BUSES[b].zone];
    marginalZonal[b] = arbitrage(pz, 1, usable, o.roundTrip, o.degCost).value / 1000;
  }

  // Realised fleet economics at the price it is actually settled against.
  let fleetRevenue = 0, fleetPower = 0;
  for (let e = 0; e < entities.length; e++) {
    const en = entities[e];
    if (en.cls !== "resi" || en.power <= 0) continue;
    fleetPower += en.power;
    const nodal = o.signal === "nodal";
    for (let t = 0; t < T; t++) {
      const p = nodal ? hours[t].lmp[en.bus] : zp[BUSES[en.bus].zone][t];
      fleetRevenue += p * (dis[e][t] - ch[e][t]) - o.degCost * (dis[e][t] + ch[e][t]);
    }
  }

  const loadWeighted = () => {
    let num = 0, den = 0;
    for (let t = 0; t < T; t++) for (let b = 0; b < NB; b++) { num += hours[t].lmp[b] * load[t][b]; den += load[t][b]; }
    return num / den;
  };

  const allP = [];
  for (let t = 0; t < T; t++) for (let b = 0; b < NB; b++) allP.push(hours[t].lmp[b]);

  return {
    opts: o, meta,
    lmp, cong, lambda, curtail, shed, zp, binding,
    flows: hours.map((h) => h.flow),
    marginal, marginalZonal,
    stats: {
      avgLoadWeighted: loadWeighted(),
      peakPrice: Math.max(...allP),
      curtailGWh: curtail.reduce((a, c) => a + c, 0) / 1000,
      shedGWh: shed.reduce((a, c) => a + c, 0) / 1000,
      fleetPowerGW: fleetPower / 1000,
      fleetEnergyGWh: entities.filter((e) => e.cls === "resi").reduce((a, c) => a + c.energy, 0) / 1000,
      fleetRevPerKWday: fleetPower > 0 ? fleetRevenue / (fleetPower * 1000) : 0,
    },
  };
}

export { ZONES, BUSES, LINES, GTCS };
