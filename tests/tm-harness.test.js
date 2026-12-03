// The /tm turn loop against a scripted engine. The script is the fixture:
// every expected play below is read straight off it, not computed.
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { BOT_PACE_MS, STALE_STATUS, createHarness } from "../components/tm/harness.js";

const position = (status, toMove) => ({ status, to_move: toMove, candidates: [], game: { human: "witches" } });

// Walks `positions` one step per accepted play. Versions start at 1 and
// bump on every new_game, play and undo, as the real api does.
function scriptedEngine(positions) {
  const calls = [];
  let at = 0;
  let version = 0;
  const current = () => ({ ...positions[at], version });
  const stale = () => Object.assign(new Error("stale move"), { status: STALE_STATUS });
  const api = {
    new_game: () => { at = 0; version += 1; return current(); },
    view: () => current(),
    undo: () => { at = Math.max(0, at - 1); version += 1; return current(); },
    play: (index, wanted) => {
      if (wanted !== version) throw stale();
      at += 1;
      version += 1;
      return current();
    },
  };
  return {
    calls,
    bump: () => { version += 1; },
    call: async (name, ...args) => {
      calls.push([name, ...args]);
      return api[name](...args);
    },
  };
}

const answering = (answers) => {
  const asked = [];
  return {
    asked,
    getOpponent: (faction) => ({
      id: `fixed:${faction}`,
      label: faction,
      choose: async ({ view }) => { asked.push([faction, view.version]); return answers[faction]; },
    }),
  };
};

const plays = (engine) => engine.calls.filter(([name]) => name === "play");
const instant = async () => {};

describe("createHarness", () => {
  test("a human decision waits: nobody is asked and nothing is played", async () => {
    const engine = scriptedEngine([position("human", "witches"), position("over", null)]);
    const seats = answering({});
    const harness = createHarness({ engine, ...seats, sleep: instant });
    await harness.newGame(7, 0);
    assert.equal(harness.getState().view.status, "human");
    assert.deepEqual(seats.asked, []);
    assert.deepEqual(plays(engine), []);
    assert.deepEqual(engine.calls, [["new_game", 7, 0]]);
  });

  test("the human's click plays that index against the view's version", async () => {
    const engine = scriptedEngine([position("human", "witches"), position("over", null)]);
    const harness = createHarness({ engine, ...answering({}), sleep: instant });
    await harness.newGame(7, 0);
    await harness.play(4);
    // new_game made version 1, so the click is play(4, 1)
    assert.deepEqual(plays(engine), [["play", 4, 1]]);
    assert.equal(harness.getState().view.status, "over");
  });

  test("a click while it is a bot's decision is ignored", async () => {
    const engine = scriptedEngine([position("over", null)]);
    const harness = createHarness({ engine, ...answering({}), sleep: instant });
    await harness.newGame(7, 0);
    await harness.play(0);
    assert.deepEqual(plays(engine), []);
  });

  test("a bot seat asks its own opponent and plays the answer, then waits for the human", async () => {
    const engine = scriptedEngine([position("bot", "nomads"), position("bot", "giants"), position("human", "witches")]);
    const seats = answering({ nomads: 3, giants: 5 });
    const harness = createHarness({ engine, ...seats, sleep: instant });
    await harness.newGame(1, 2);
    // nomads decide at version 1, giants at version 2
    assert.deepEqual(seats.asked, [["nomads", 1], ["giants", 2]]);
    assert.deepEqual(plays(engine), [["play", 3, 1], ["play", 5, 2]]);
    assert.equal(harness.getState().view.status, "human");
    assert.equal(harness.getState().thinking, null);
  });

  test("getOpponent is handed the view the decision belongs to", async () => {
    const engine = scriptedEngine([position("bot", "nomads"), position("human", "witches")]);
    const given = [];
    const harness = createHarness({
      engine,
      getOpponent: (faction, view) => { given.push([faction, view.to_move, view.version]); return { choose: async () => 0 }; },
      sleep: instant,
    });
    await harness.newGame(1, 1);
    assert.deepEqual(given, [["nomads", "nomads", 1]]);
  });

  test("every bot move is paced by BOT_PACE_MS", async () => {
    const engine = scriptedEngine([position("bot", "nomads"), position("bot", "giants"), position("human", "witches")]);
    const waits = [];
    const harness = createHarness({
      engine,
      ...answering({ nomads: 0, giants: 0 }),
      sleep: async (ms) => { waits.push(ms); },
    });
    await harness.newGame(1, 2);
    assert.deepEqual(waits, [BOT_PACE_MS, BOT_PACE_MS]);
    assert.equal(BOT_PACE_MS, 350);
  });

  test("watch mode: four bot seats play to the end on their own", async () => {
    const engine = scriptedEngine([
      position("bot", "witches"), position("bot", "nomads"), position("bot", "giants"),
      position("bot", "dwarves"), position("bot", "witches"), position("over", null),
    ]);
    const seats = answering({ witches: 1, nomads: 2, giants: 3, dwarves: 0 });
    const harness = createHarness({ engine, ...seats, sleep: instant });
    await harness.newGame(9, "watch");
    assert.deepEqual(plays(engine), [
      ["play", 1, 1], ["play", 2, 2], ["play", 3, 3], ["play", 0, 4], ["play", 1, 5],
    ]);
    assert.equal(harness.getState().view.status, "over");
    assert.equal(harness.getState().error, null);
  });

  test("a stale refusal discards the answer and picks the position up again", async () => {
    const engine = scriptedEngine([position("bot", "nomads"), position("human", "witches")]);
    let first = true;
    const harness = createHarness({
      engine,
      getOpponent: () => ({
        id: "slow",
        label: "slow",
        // the position moves on once while the first answer is being worked out
        choose: async () => { if (first) { first = false; engine.bump(); } return 6; },
      }),
      sleep: instant,
    });
    await harness.newGame(1, 1);
    // play(6, 1) is refused at version 2; the view is re-read and the bot
    // is asked again, this time for version 2
    assert.deepEqual(engine.calls, [["new_game", 1, 1], ["play", 6, 1], ["view"], ["play", 6, 2]]);
    assert.equal(harness.getState().error, null);
    assert.equal(harness.getState().view.status, "human");
  });

  test("a new game while an opponent is thinking aborts it and drops its answer", async () => {
    const engine = scriptedEngine([position("bot", "nomads"), position("human", "witches")]);
    let release;
    let seen;
    let asked;
    const waiting = new Promise((resolve) => { asked = resolve; });
    const harness = createHarness({
      engine,
      getOpponent: () => ({
        id: "slow",
        label: "slow",
        choose: ({ signal }) => new Promise((resolve) => { seen = signal; release = resolve; asked(); }),
      }),
      sleep: instant,
    });
    const firstGame = harness.newGame(1, 1);
    await waiting;
    assert.equal(harness.getState().thinking, "nomads");
    const secondGame = harness.newGame(2, 1);
    assert.equal(seen.aborted, true);
    release(8);
    await firstGame;
    // the second game asks again; let that one hang and check nothing was played for the first
    assert.deepEqual(plays(engine), []);
    release(2);
    await secondGame;
    // the only play is the second game's answer, against version 2
    assert.deepEqual(plays(engine), [["play", 2, 2]]);
  });

  test("undo while an opponent is thinking aborts it too", async () => {
    const engine = scriptedEngine([position("human", "witches"), position("bot", "nomads"), position("over", null)]);
    let release;
    let seen;
    let asked;
    const waiting = new Promise((resolve) => { asked = resolve; });
    const harness = createHarness({
      engine,
      getOpponent: () => ({
        id: "slow",
        label: "slow",
        choose: ({ signal }) => new Promise((resolve) => { seen = signal; release = resolve; asked(); }),
      }),
      sleep: instant,
    });
    await harness.newGame(1, 0);
    const moved = harness.play(0);
    await waiting;
    const undone = harness.undo();
    assert.equal(seen.aborted, true);
    release(1);
    await Promise.all([moved, undone]);
    assert.deepEqual(plays(engine), [["play", 0, 1]]);
    assert.equal(harness.getState().view.status, "human");
  });

  test("an opponent's failure stops the loop with its message; retry asks again", async () => {
    const engine = scriptedEngine([position("bot", "nomads"), position("human", "witches")]);
    let healthy = false;
    const harness = createHarness({
      engine,
      getOpponent: () => ({
        id: "flaky",
        label: "flaky",
        choose: async () => { if (!healthy) throw new Error("the model is down"); return 1; },
      }),
      sleep: instant,
    });
    await harness.newGame(1, 1);
    assert.equal(harness.getState().error, "the model is down");
    assert.equal(harness.getState().view.status, "bot");
    assert.deepEqual(plays(engine), []);
    healthy = true;
    await harness.retry();
    assert.equal(harness.getState().error, null);
    assert.deepEqual(plays(engine), [["play", 1, 1]]);
  });

  test("states are frozen and replaced, never edited in place", async () => {
    const engine = scriptedEngine([position("human", "witches")]);
    const seen = [];
    const harness = createHarness({ engine, ...answering({}), onChange: (state) => seen.push(state), sleep: instant });
    await harness.newGame(1, 0);
    assert.ok(seen.length >= 2);
    assert.ok(seen.every(Object.isFrozen));
    assert.equal(new Set(seen).size, seen.length);
  });
});
