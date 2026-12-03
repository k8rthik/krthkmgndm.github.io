// Tests for the /tm derivations. Expected values are worked out by hand in
// the comments, never by re-running the code under test.
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
  BOARD_PAD, HEX_RADIUS, RECENT_MAX, boardHexes, boardSize, bonusLeft, cultRows, groupCandidates,
  hexCentre, hexClick, hexCorners, incomeLine, kindText, lastMoveHexes, narrowCandidates, poolTiles,
  recentMoves, resourceLine, roundMark, seatArgument, seatOptions, standings, statusText, targetHexes,
  trackLine,
} from "../components/tm/derive.js";

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-3, `${actual} is not ${expected}`);

// radius 20: a hex is 20*sqrt(3) = 34.641 wide, rows are 30 apart, and the
// whole board is inset by BOARD_PAD = 2
describe("hexCentre", () => {
  test("constants the worked numbers below assume", () => {
    assert.equal(HEX_RADIUS, 20);
    assert.equal(BOARD_PAD, 2);
  });

  test("A1 (row 0, col 0) sits half a hex in and one radius down", () => {
    const { x, y } = hexCentre({ row: 0, col: 0 });
    near(x, 19.3205); // 2 + 34.641 / 2
    assert.equal(y, 22); // 2 + 20
  });

  test("B1 (row 1, col 0): odd rows shift right by half a hex", () => {
    const { x, y } = hexCentre({ row: 1, col: 0 });
    near(x, 36.641); // 2 + 17.3205 + 0.5 * 34.641
    assert.equal(y, 52); // 2 + 20 + 30
  });

  test("E5 (row 4, col 4): even rows do not shift", () => {
    const { x, y } = hexCentre({ row: 4, col: 4 });
    near(x, 157.8845); // 2 + 17.3205 + 4 * 34.641
    assert.equal(y, 142); // 2 + 20 + 4 * 30
  });

  test("H8 (row 7, col 11)", () => {
    const { x, y } = hexCentre({ row: 7, col: 11 });
    near(x, 417.692); // 2 + 17.3205 + 11.5 * 34.641
    assert.equal(y, 232); // 2 + 20 + 7 * 30
  });

  test("radius 1, second column", () => {
    const { x, y } = hexCentre({ row: 0, col: 1 }, 1);
    near(x, 2 + 0.866025 + 1.732051);
    assert.equal(y, 3);
  });
});

describe("hexCorners", () => {
  test("pointy-top: first corner straight up, then clockwise", () => {
    const corners = hexCorners({ x: 0, y: 0 }, 2);
    // top (0,-2), upper right (sqrt3,-1), lower right (sqrt3,1), bottom (0,2), lower left, upper left
    const expected = [[0, -2], [1.7320508, -1], [1.7320508, 1], [0, 2], [-1.7320508, 1], [-1.7320508, -1]];
    assert.equal(corners.length, 6);
    corners.forEach(([x, y], k) => { near(x, expected[k][0]); near(y, expected[k][1]); });
  });
});

describe("boardSize", () => {
  test("a 13-wide, 9-row board", () => {
    // widest row is an even one: 13 hexes = 450.333, plus 2 of padding each side
    // tallest: row 8 centre at 262, plus radius 20, plus padding 2
    const board = [{ row: 0, col: 12 }, { row: 1, col: 11 }, { row: 8, col: 0 }];
    const { width, height } = boardSize(board);
    near(width, 454.333);
    assert.equal(height, 284);
  });
});

describe("boardHexes", () => {
  const board = [
    { key: "A1", row: 0, col: 0, terrain: "brown", adj: [] },
    { key: "A2", row: 0, col: 1, terrain: "gray", adj: [] },
    { key: "r0", row: 1, col: 1, terrain: "river", adj: [] },
  ];

  test("lays the game's changes over the base map and flags rivers", () => {
    const hexes = boardHexes(board, { A2: { terrain: "brown", building: "D", owner: "cultists" } });
    assert.deepEqual(hexes, [
      { key: "A1", row: 0, col: 0, terrain: "brown", building: null, owner: null, river: false },
      { key: "A2", row: 0, col: 1, terrain: "brown", building: "D", owner: "cultists", river: false },
      { key: "r0", row: 1, col: 1, terrain: "river", building: null, owner: null, river: true },
    ]);
  });

  test("leaves the board it was given alone", () => {
    const before = JSON.stringify(board);
    boardHexes(board, { A1: { terrain: "red", building: null, owner: null } });
    assert.equal(JSON.stringify(board), before);
  });
});

const CANDIDATES = [
  { index: 0, verb: "pass", move: "pass tile=BON1", text: "Pass, take BON1", hexes: [] },
  { index: 1, verb: "upgrade", move: "upgrade loc=A4 building=TP", text: "Upgrade A4 to trading post", hexes: ["A4"] },
  { index: 2, verb: "build", move: "build loc=B2", text: "Build dwelling on B2", hexes: ["B2"] },
  { index: 3, verb: "zap", move: "zap", text: "Zap", hexes: [] },
  { index: 4, verb: "transform", move: "transform loc=B2 color=blue", text: "Transform B2 to blue", hexes: ["B2"] },
  { index: 5, verb: "bridge", move: "bridge a=A4 b=C1", text: "Bridge A4 to C1", hexes: ["A4", "C1"] },
  { index: 6, verb: "build", move: "build loc=D5", text: "Build dwelling on D5", hexes: ["D5"] },
  { index: 7, verb: "alter_ego", move: "alter_ego", text: "Alter ego", hexes: [] },
];

describe("groupCandidates", () => {
  test("groups by verb in turn order; unknown verbs go last, alphabetically", () => {
    const groups = groupCandidates(CANDIDATES);
    assert.deepEqual(groups.map((g) => g.verb), ["build", "upgrade", "transform", "bridge", "pass", "alter_ego", "zap"]);
    assert.deepEqual(groups.map((g) => g.label), ["build", "upgrade", "transform", "bridge", "pass", "alter ego", "zap"]);
    assert.deepEqual(groups[0].items.map((c) => c.index), [2, 6]);
  });

  test("no candidates, no groups", () => {
    assert.deepEqual(groupCandidates([]), []);
  });
});

describe("hex targets", () => {
  test("targetHexes lists each named hex once, in first-seen order", () => {
    assert.deepEqual(targetHexes(CANDIDATES), ["A4", "B2", "C1", "D5"]);
  });

  test("a hex only one move names plays that move", () => {
    assert.deepEqual(hexClick(CANDIDATES, "D5"), { type: "play", index: 6 });
    assert.deepEqual(hexClick(CANDIDATES, "C1"), { type: "play", index: 5 });
  });

  test("a hex several moves share narrows the list to them", () => {
    assert.deepEqual(hexClick(CANDIDATES, "B2"), { type: "narrow", key: "B2", indices: [2, 4] });
    assert.deepEqual(hexClick(CANDIDATES, "A4"), { type: "narrow", key: "A4", indices: [1, 5] });
  });

  test("a hex no move names does nothing", () => {
    assert.deepEqual(hexClick(CANDIDATES, "I12"), { type: "none" });
    assert.deepEqual(hexClick([], "A4"), { type: "none" });
  });

  test("narrowCandidates keeps the moves on a hex, or everything when no hex is picked", () => {
    assert.deepEqual(narrowCandidates(CANDIDATES, "A4").map((c) => c.index), [1, 5]);
    assert.equal(narrowCandidates(CANDIDATES, null).length, 8);
  });
});

const entry = (i, faction, bot, hexes = [], forced = false) => ({ i, faction, bot, hexes, forced });

describe("recentMoves / lastMoveHexes", () => {
  const log = [
    entry(0, "nomads", true, ["A5"]),
    entry(1, "witches", false, ["C2"]),
    entry(2, "nomads", true, ["B1"]),
    entry(3, "giants", true),
    entry(4, "dwarves", true, ["B1", "E8"]),
  ];

  test("with a human: everything after the human's last move", () => {
    assert.deepEqual(recentMoves(log, "witches").map((e) => e.i), [2, 3, 4]);
    assert.deepEqual(lastMoveHexes(log, "witches"), ["B1", "E8"]);
  });

  test("the human just moved: nothing is recent", () => {
    assert.deepEqual(recentMoves(log.slice(0, 2), "witches"), []);
    assert.deepEqual(lastMoveHexes(log.slice(0, 2), "witches"), []);
  });

  test("before the human has moved at all: every bot move so far", () => {
    assert.deepEqual(recentMoves(log.slice(0, 1), "witches").map((e) => e.i), [0]);
  });

  test("watching: only the latest move", () => {
    assert.deepEqual(recentMoves(log, null).map((e) => e.i), [4]);
    assert.deepEqual(lastMoveHexes(log, null), ["B1", "E8"]);
    assert.deepEqual(recentMoves([], null), []);
  });

  test("the status list shows at most eight", () => {
    assert.equal(RECENT_MAX, 8);
  });
});

describe("standings", () => {
  const seats = ["witches", "nomads", "giants", "dwarves"];

  test("highest first", () => {
    assert.deepEqual(standings({ witches: 67, nomads: 80, giants: 69, dwarves: 77 }, seats), [
      { faction: "nomads", vp: 80, place: 1 },
      { faction: "dwarves", vp: 77, place: 2 },
      { faction: "giants", vp: 69, place: 3 },
      { faction: "witches", vp: 67, place: 4 },
    ]);
  });

  test("a tie shares the place, keeps seat order, and skips the next place", () => {
    assert.deepEqual(standings({ witches: 90, nomads: 100, giants: 90, dwarves: 50 }, seats), [
      { faction: "nomads", vp: 100, place: 1 },
      { faction: "witches", vp: 90, place: 2 },
      { faction: "giants", vp: 90, place: 2 },
      { faction: "dwarves", vp: 50, place: 4 },
    ]);
  });
});

const FACTION = {
  vp: 24, c: 12, w: 4, p: 1, pw: [3, 5, 0], shipping: 0, dig: 1, keys: 1,
  cults: { FIRE: 0, WATER: 2, EARTH: 0, AIR: 10 }, bonus: "BON5", favors: [], towns: [], passed: false,
  income: { C: 5, W: 3, P: 1, PW: 2 },
};

describe("faction lines", () => {
  test("resources, tracks and income in snellman's terse form", () => {
    assert.equal(resourceLine(FACTION), "12 c, 4 w, 1 p, 24 vp, 3/5/0 pw");
    assert.equal(trackLine(FACTION), "dig 1, ship 0, keys 1");
    assert.equal(incomeLine(FACTION), "income: +5 c, +3 w, +1 p, +2 pw");
  });
});

describe("cultRows", () => {
  const factions = {
    witches: { cults: { FIRE: 0, WATER: 2, EARTH: 0, AIR: 10 } },
    nomads: { cults: { FIRE: 2, WATER: 2, EARTH: 0, AIR: 0 } },
  };
  const rows = cultRows(factions, ["witches", "nomads"]);

  test("eleven rows, 10 down to 0, four cells each", () => {
    assert.deepEqual(rows.map((r) => r.level), [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    assert.ok(rows.every((r) => r.cells.length === 4));
  });

  test("each faction sits on its level in each cult, in seat order", () => {
    // columns are FIRE, WATER, EARTH, AIR
    assert.deepEqual(rows[0].cells, [[], [], [], ["witches"]]);
    assert.deepEqual(rows[8].cells, [["nomads"], ["witches", "nomads"], [], []]);
    assert.deepEqual(rows[10].cells, [["witches"], [], ["witches", "nomads"], ["nomads"]]);
    assert.deepEqual(rows[5].cells, [[], [], [], []]);
  });
});

describe("the pool", () => {
  test("poolTiles drops tiles that have run out", () => {
    assert.deepEqual(poolTiles({ FAV1: 1, FAV5: 3, FAV9: 0 }, { FAV1: "+3 FIRE", FAV5: "+2 FIRE | town power 6" }), [
      { id: "FAV1", text: "+3 FIRE", count: 1 },
      { id: "FAV5", text: "+2 FIRE | town power 6", count: 3 },
    ]);
    assert.deepEqual(poolTiles(), []);
  });

  test("bonusLeft is the tiles nobody holds, with their coins", () => {
    const game = { bonus_tiles: ["BON1", "BON3", "BON5"], bonus_tile_text: { BON1: "+2 C", BON3: "+6 C", BON5: "+3 PW +1 W" } };
    const state = { factions: { witches: { bonus: "BON5" }, nomads: { bonus: null } }, bonus_coins: { BON1: 2, BON3: 0, BON5: 0 } };
    assert.deepEqual(bonusLeft(game, state), [
      { id: "BON1", text: "+2 C", coins: 2 },
      { id: "BON3", text: "+6 C", coins: 0 },
    ]);
  });
});

describe("roundMark", () => {
  test("the current round, the ones behind it and the ones ahead", () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6].map((tile) => roundMark(3, tile)), ["past", "past", "now", "ahead", "ahead", "ahead"]);
  });

  test("once the game is over every round is behind us", () => {
    assert.deepEqual([5, 6].map((tile) => roundMark(6, tile, true)), ["past", "past"]);
  });

  test("during setup (round 0) nothing is current or past", () => {
    assert.deepEqual([1, 6].map((tile) => roundMark(0, tile)), ["ahead", "ahead"]);
  });
});

describe("seats", () => {
  test("the four factions by seat index, then watch", () => {
    assert.deepEqual(seatOptions(["witches", "nomads", "giants", "dwarves"]), [
      { value: "0", label: "witches" }, { value: "1", label: "nomads" },
      { value: "2", label: "giants" }, { value: "3", label: "dwarves" },
      { value: "watch", label: "watch" },
    ]);
  });

  test("seatArgument is what new_game takes", () => {
    assert.equal(seatArgument("2"), 2);
    assert.equal(seatArgument("watch"), "watch");
  });
});

describe("statusText", () => {
  const game = { human: "witches", seats: ["witches", "nomads", "giants", "dwarves"] };

  test("no game", () => {
    assert.equal(statusText({ view: null }), "no game yet");
    assert.equal(statusText({ view: { status: "idle", version: 0 } }), "no game yet");
  });

  test("the human's decision names the faction, the round and the number of moves", () => {
    const view = { status: "human", game, round: 2, to_move: "witches", kind: "leech", candidates: [{}, {}] };
    assert.equal(statusText({ view }), "your move (witches), round 2: power offer, 2 legal moves");
  });

  test("round 0 reads as setup", () => {
    const view = { status: "human", game, round: 0, to_move: "witches", kind: "setup_dwelling", candidates: [{}] };
    assert.equal(statusText({ view }), "your move (witches), setup: starting dwelling, 1 legal moves");
  });

  test("a bot's decision says who, with which opponent, and whether it has been asked", () => {
    const view = { status: "bot", game, round: 4, to_move: "giants", kind: "action", candidates: [] };
    assert.equal(statusText({ view, thinking: "giants", opponentLabel: "random" }), "giants (random) is thinking, round 4: turn");
    assert.equal(statusText({ view, thinking: null }), "giants to move, round 4: turn");
  });

  test("an unknown decision kind is shown with its underscores opened", () => {
    assert.equal(kindText("cultist_bonus_due"), "cultist bonus due");
  });

  test("game over, from the human's seat", () => {
    const over = (final_vp) => ({ status: "over", game, final_vp, vp: final_vp });
    assert.equal(statusText({ view: over({ witches: 120, nomads: 80, giants: 69, dwarves: 77 }) }), "game over: you won with 120 vp");
    // nomads 80 and dwarves 77 are ahead of the human's 70, so 3rd, 10 behind
    assert.equal(
      statusText({ view: over({ witches: 70, nomads: 80, giants: 69, dwarves: 77 }) }),
      "game over: you finished 3rd with 70 vp, 10 behind nomads",
    );
  });

  test("game over when watching names the winner", () => {
    const view = { status: "over", game: { ...game, human: null }, final_vp: { witches: 67, nomads: 80, giants: 69, dwarves: 77 } };
    assert.equal(statusText({ view }), "game over: nomads won with 80 vp");
  });
});
