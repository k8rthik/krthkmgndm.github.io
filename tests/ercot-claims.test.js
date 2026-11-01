// The /ercot page prose quotes model results ("what the model says", "how it
// works", "where the numbers come from"). These tests run the model for the
// scenario each sentence describes and hold the prose to it.
//
// Scenario: what a reader sees on first load. The page opens at Base today
// (Gen 1, 20% held back, settled at the Load Zone price, REP territory only),
// next to the same day with no fleet. Fleet sizes go through the page's own
// logarithmic slider, so "20,000 homes" is the 20,055 the slider lands on and
// the "1M homes" mark is 998,448.
//
// Tolerances follow how each figure is rounded in the text: "$38" is a whole
// dollar (±0.5), "$8.06", "$0.10" and "$0.03" are to the cent (±0.005),
// "13.3 GWh" is to a tenth (±0.05), "none is shed" is under the 0.05 GWh the
// page rounds to 0.0, "about fourteen hours" is ±1.
//
// A claim the current model does not reproduce is marked `todo` with the
// model's number: the assertion stays at the prose's figure (never loosened)
// and still runs, but the suite stays green until the prose or the model is
// changed on purpose. None is marked today.
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { DEFAULTS, simulate } from "../components/ercot/engine.js";
import { BUS_INDEX, SWCAP, LOW_CAP } from "../components/ercot/grid.js";
import { MAX_HOMES, homesFromSlider, sliderFromHomes } from "../components/ercot/format.js";

const onSlider = (homes) => homesFromSlider(sliderFromHomes(homes, MAX_HOMES), MAX_HOMES);
const PAGE_HOMES = onSlider(20000);
const MILLION_MARK = onSlider(1e6);
const PINNED_EPS = 0.01; // $/MWh: a bus "sits at -$8" when its LMP is -8 to the cent
const WIND_OFFER = -8;

const within = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ""} model ${actual}, prose ${expected} (±${tol})`);

function pageRun(day) {
  return { base: simulate({ day, homes: 0 }), run: simulate({ day, homes: PAGE_HOMES }) };
}

const spring = pageRun("spring");
const summer = pageRun("summer");
const winter = pageRun("winter");
const P = BUS_INDEX.PANH;
const S = BUS_INDEX.SRGV;
const hours = (r) => Array.from(r.lambda.keys());
const pinnedHours = (r) => hours(r).filter((t) => Math.abs(r.lmp[P][t] - WIND_OFFER) < PINNED_EPS);

describe("congestion lives in surplus hours", () => {
  test("spring: the Panhandle sits at -$8 for about fourteen hours, from 18:00 into the morning", () => {
    // one unbroken run that opens at 18:00 and closes before noon
    for (const r of [spring.base, spring.run]) {
      const pinned = pinnedHours(r);
      within(pinned.length, 14, 1, "pinned hours");
      const run = pinned.map((_, i) => (18 + i) % 24);
      assert.deepEqual(pinned, [...run].sort((a, b) => a - b), "contiguous from 18:00");
      assert.ok(run.at(-1) < 12, `pinned until ${run.at(-1)}:00`);
    }
  });

  test("spring: a $38 basis to the South coast, entirely congestion", () => {
    // basis = SRGV - PANH at the hour it is widest; both buses share lambda,
    // so the whole of it must be the difference in congestion components
    const r = spring.run;
    const basis = hours(r).map((t) => r.lmp[S][t] - r.lmp[P][t]);
    const widest = Math.max(...basis);
    within(widest, 38, 0.5, "widest basis");
    for (const t of hours(r)) {
      within(basis[t], r.cong[S][t] - r.cong[P][t], 1e-6, `hour ${t} congestion`);
    }
  });

  test("spring: the South coast clears near $30 while the Panhandle is pinned", () => {
    // "near $30" read as the nearest $5: every pinned hour's median SRGV price
    const r = spring.run;
    const prices = pinnedHours(r).map((t) => r.lmp[S][t]).sort((a, b) => a - b);
    within(prices[Math.floor(prices.length / 2)], 30, 2.5, "median SRGV");
  });

  test("summer peak evening: nothing binds at all", () => {
    for (const r of [summer.base, summer.run]) {
      assert.deepEqual(r.binding.map((h) => h.length), Array(24).fill(0));
    }
  });
});

describe("cheap is not the same as valuable", () => {
  const W = BUS_INDEX.WPERM;
  const lowestTwo = (vals) => Object.keys(BUS_INDEX)
    .sort((a, b) => vals[BUS_INDEX[a]] - vals[BUS_INDEX[b]]).slice(0, 2).sort();

  test("spring: the Panhandle and the Permian are the two cheapest buses and the two worst for the next battery", () => {
    const r = spring.run;
    const means = Object.values(BUS_INDEX).map((b) => r.lmp[b].reduce((a, c) => a + c, 0) / r.lmp[b].length);
    assert.deepEqual(lowestTwo(means), ["PANH", "WPERM"], "cheapest");
    // "put a battery" at the bus = valued at that bus's own LMP
    assert.deepEqual(lowestTwo(r.marginal), ["PANH", "WPERM"], "least valuable");
  });

  test("spring: the Permian's grid batteries spend its spread down to exactly their round trip", () => {
    // buy at the low, sell at the high: (high - $4) x 0.86 = low + $4 leaves no margin
    const p = spring.run.lmp[W];
    const lo = Math.min(...p), hi = Math.max(...p);
    within(hi, (lo + DEFAULTS.degCost) / DEFAULTS.roundTrip + DEFAULTS.degCost, 0.005, "Permian's high price");
  });
});

describe("firmness dominates arbitrage", () => {
  test("winter: the opening fleet earns about $8.06 per kW per day", () => {
    within(winter.run.stats.fleetRevPerKWday, 8.06, 0.005);
  });

  test("spring: the fleet earns roughly $0.03 per kW per day", () => {
    within(spring.run.stats.fleetRevPerKWday, 0.03, 0.005);
  });

  test("by two orders of magnitude", () => {
    assert.ok(winter.run.stats.fleetRevPerKWday / spring.run.stats.fleetRevPerKWday >= 100);
  });

  test("winter: 13.3 GWh of load is shed with no fleet", () => {
    within(winter.base.stats.shedGWh, 13.3, 0.05);
  });

  test("winter: at the 1M-homes mark none is shed and the fleet earns about $0.10 per kW per day", () => {
    const r = simulate({ day: "winter", homes: MILLION_MARK });
    within(r.stats.shedGWh, 0, 0.05, "shed GWh");
    within(r.stats.fleetRevPerKWday, 0.10, 0.005, "$/kW-day");
  });
});

describe("stated parameters", () => {
  test("86% round trip and $4/MWh degradation", () => {
    assert.equal(DEFAULTS.roundTrip, 0.86);
    assert.equal(DEFAULTS.degCost, 4);
  });

  test("$5,000/MWh offer cap against a -$251/MWh floor", () => {
    assert.equal(SWCAP, 5000);
    assert.equal(LOW_CAP, -251);
  });
});
