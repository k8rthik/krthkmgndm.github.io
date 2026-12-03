// Pure derivations for /tm: geometry, move grouping, click targets and the
// text lines the renderers print. Raw-Node loadable; see tests/tm-derive.test.js.

export const HEX_RADIUS = 20;
export const BOARD_PAD = 2;
export const CULTS = ["FIRE", "WATER", "EARTH", "AIR"];
export const CULT_TOP = 10;
export const TERRAINS = ["yellow", "brown", "black", "blue", "green", "gray", "red"];
export const WATCH = "watch";
export const RECENT_MAX = 8;

const SQRT3 = Math.sqrt(3);

// candidate verbs in the order a turn is usually thought about
const VERB_GROUPS = [
  ["build", "build"],
  ["upgrade", "upgrade"],
  ["transform", "transform"],
  ["dig", "dig"],
  ["send", "send priest"],
  ["action", "power action"],
  ["advance", "advance"],
  ["bridge", "bridge"],
  ["connect", "connect"],
  ["convert", "convert"],
  ["burn", "burn power"],
  ["leech", "take power"],
  ["decline", "decline power"],
  ["gain_favor", "favor tile"],
  ["gain_town", "town tile"],
  ["gain_cult", "cult step"],
  ["lose_cult", "cult step back"],
  ["lose_spade", "forfeit spades"],
  ["lose_marker", "give up"],
  ["pass", "pass"],
  ["done", "end turn"],
];
const VERB_RANK = new Map(VERB_GROUPS.map(([verb], rank) => [verb, rank]));
const VERB_LABEL = new Map(VERB_GROUPS);

const KIND_TEXT = {
  action: "turn",
  setup_dwelling: "starting dwelling",
  setup_bonus: "starting bonus tile",
  spade: "spades to use",
  leech: "power offer",
  gain_favor: "favor tile",
  gain_town: "town tile",
  cult_choice: "cult choice",
  convert_w_to_p: "worker to priest",
  bridge: "bridge to place",
  free_d: "free dwelling",
  free_tp: "free trading post",
  free_tf: "free transform",
};

const spaced = (name) => String(name ?? "").replace(/_/g, " ");

export function kindText(kind) {
  return KIND_TEXT[kind] ?? spaced(kind);
}

// Pointy-top hexes: a row is one hex-width per column, odd rows sit half a
// hex to the right, rows are 1.5 radii apart.
export function hexCentre({ row, col }, radius = HEX_RADIUS) {
  const width = SQRT3 * radius;
  return {
    x: BOARD_PAD + width / 2 + (col + (row % 2 ? 0.5 : 0)) * width,
    y: BOARD_PAD + radius + row * 1.5 * radius,
  };
}

export function hexCorners({ x, y }, radius = HEX_RADIUS) {
  return [-90, -30, 30, 90, 150, 210].map((degrees) => {
    const angle = (Math.PI / 180) * degrees;
    return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
  });
}

export function boardSize(board, radius = HEX_RADIUS) {
  const centres = board.map((hex) => hexCentre(hex, radius));
  const halfWidth = (SQRT3 * radius) / 2;
  return {
    width: Math.max(0, ...centres.map((c) => c.x + halfWidth)) + BOARD_PAD,
    height: Math.max(0, ...centres.map((c) => c.y + radius)) + BOARD_PAD,
  };
}

// The board as drawn: the base map with the game's changes laid over it.
export function boardHexes(board, changed = {}) {
  return board.map((hex) => {
    const now = changed[hex.key];
    return {
      key: hex.key,
      row: hex.row,
      col: hex.col,
      terrain: now?.terrain ?? hex.terrain,
      building: now?.building ?? null,
      owner: now?.owner ?? null,
      river: hex.terrain === "river",
    };
  });
}

export function groupCandidates(candidates) {
  const verbs = [...new Set(candidates.map((c) => c.verb))].sort(
    (a, b) =>
      (VERB_RANK.get(a) ?? VERB_GROUPS.length) - (VERB_RANK.get(b) ?? VERB_GROUPS.length) ||
      a.localeCompare(b),
  );
  return verbs.map((verb) => ({
    verb,
    label: VERB_LABEL.get(verb) ?? spaced(verb),
    items: candidates.filter((c) => c.verb === verb),
  }));
}

export function targetHexes(candidates) {
  return [...new Set(candidates.flatMap((c) => c.hexes))];
}

// What a click on a hex means for the current offer: nothing, the one move
// that names it, or a narrowing of the move list when several moves share it.
export function hexClick(candidates, key) {
  const touching = candidates.filter((c) => c.hexes.includes(key));
  if (touching.length === 0) return { type: "none" };
  if (touching.length === 1) return { type: "play", index: touching[0].index };
  return { type: "narrow", key, indices: touching.map((c) => c.index) };
}

export function narrowCandidates(candidates, key) {
  return key == null ? candidates : candidates.filter((c) => c.hexes.includes(key));
}

// The moves made since the human last chose; with no human at the table,
// just the latest move.
export function recentMoves(log, human) {
  if (human == null) return log.slice(-1);
  const lastOwn = log.reduce((latest, entry) => (entry.bot ? latest : Math.max(latest, entry.i)), -1);
  return log.filter((entry) => entry.i > lastOwn);
}

export function lastMoveHexes(log, human) {
  return [...new Set(recentMoves(log, human).flatMap((entry) => entry.hexes))];
}

// Highest first; equal scores share a place and the next place is skipped.
export function standings(vp, seats) {
  const order = seats
    .map((faction, seat) => ({ faction, seat, vp: vp[faction] ?? 0 }))
    .sort((a, b) => b.vp - a.vp || a.seat - b.seat);
  return order.map(({ faction, vp: score }) => ({
    faction,
    vp: score,
    place: 1 + order.filter((other) => other.vp > score).length,
  }));
}

export function resourceLine(f) {
  return `${f.c} c, ${f.w} w, ${f.p} p, ${f.vp} vp, ${f.pw.join("/")} pw`;
}

export function trackLine(f) {
  return `dig ${f.dig}, ship ${f.shipping}, keys ${f.keys}`;
}

export function incomeLine(f) {
  const { C, W, P, PW } = f.income;
  return `income: +${C} c, +${W} w, +${P} p, +${PW} pw`;
}

// cult -> level -> the factions standing there, in seat order
export function cultRows(factions, seats) {
  const levels = Array.from({ length: CULT_TOP + 1 }, (_, k) => CULT_TOP - k);
  return levels.map((level) => ({
    level,
    cells: CULTS.map((cult) => seats.filter((faction) => factions[faction]?.cults?.[cult] === level)),
  }));
}

export function poolTiles(left = {}, texts = {}) {
  return Object.entries(left)
    .filter(([, count]) => count > 0)
    .map(([id, count]) => ({ id, text: texts[id] ?? "", count }));
}

// bonus tiles nobody holds, with the coins that have built up on them
export function bonusLeft(game, state) {
  const held = new Set(Object.values(state.factions).map((f) => f.bonus));
  return game.bonus_tiles
    .filter((id) => !held.has(id))
    .map((id) => ({ id, text: game.bonus_tile_text?.[id] ?? "", coins: state.bonus_coins?.[id] ?? 0 }));
}

export function roundMark(round, tileRound, over = false) {
  if (over) return "past";
  if (tileRound === round) return "now";
  return tileRound < round ? "past" : "ahead";
}

export function seatOptions(seats) {
  return [...seats.map((faction, seat) => ({ value: String(seat), label: faction })), { value: WATCH, label: WATCH }];
}

// the seat control's value as new_game wants it
export function seatArgument(value) {
  return value === WATCH ? WATCH : Number(value);
}

const PLACES = ["1st", "2nd", "3rd", "4th"];

export function statusText({ view, thinking, opponentLabel }) {
  if (!view || view.status === "idle") return "no game yet";
  const you = view.game.human;
  if (view.status === "over") {
    const table = standings(view.final_vp ?? view.vp, view.game.seats);
    const best = table[0];
    const mine = table.find((row) => row.faction === you);
    if (!mine) return `game over: ${best.faction} won with ${best.vp} vp`;
    if (mine.place === 1) return `game over: you won with ${mine.vp} vp`;
    return `game over: you finished ${PLACES[mine.place - 1]} with ${mine.vp} vp, ${best.vp - mine.vp} behind ${best.faction}`;
  }
  const where = view.round > 0 ? `round ${view.round}` : "setup";
  if (view.status === "human") {
    return `your move (${view.to_move}), ${where}: ${kindText(view.kind)}, ${view.candidates.length} legal moves`;
  }
  const who = opponentLabel ? `${view.to_move} (${opponentLabel})` : view.to_move;
  return `${who} ${thinking ? "is thinking" : "to move"}, ${where}: ${kindText(view.kind)}`;
}
