// The opponent seam. An opponent is { id, label, choose({ view, engine,
// signal }) -> Promise<candidate index> }. Every kind is one entry in
// OPPONENT_KINDS; the harness and the renderers never look inside one.

export const REMOTE_TIMEOUT_MS = 120000;
export const REMOTE_ID = "remote";
export const OPPONENT_PARAM = "opponent";

const BUILTIN_PREFIX = "builtin:";

export class OpponentError extends Error {
  constructor(message) {
    super(message);
    this.name = "OpponentError";
  }
}

function builtinOpponent({ id, label }) {
  return {
    id: `${BUILTIN_PREFIX}${id}`,
    label: label.toLowerCase(),
    choose: ({ engine }) => engine.call("builtin_choose", id),
  };
}

export function normaliseUrl(url) {
  return String(url ?? "").trim().replace(/\/+$/, "");
}

// The index an answer names, or a thrown OpponentError saying why not.
export function answerIndex(answer, candidates) {
  if (answer == null || typeof answer !== "object") {
    throw new OpponentError("the opponent's answer is not a JSON object");
  }
  if ("index" in answer) {
    if (!Number.isInteger(answer.index) || !candidates.some((c) => c.index === answer.index)) {
      throw new OpponentError(
        `the opponent answered index ${JSON.stringify(answer.index)}, outside the ${candidates.length} moves offered`,
      );
    }
    return answer.index;
  }
  if (typeof answer.move === "string") {
    const named = candidates.find((c) => c.move === answer.move);
    if (!named) throw new OpponentError(`the opponent answered a move that was not offered: ${answer.move}`);
    return named.index;
  }
  throw new OpponentError("the opponent's answer has neither an index nor a move");
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function postChoose({ url, request, fetch, signal, timeoutMs }) {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  const forward = () => timeout.abort();
  signal?.addEventListener("abort", forward, { once: true });
  try {
    const response = await fetch(`${url}/choose`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal: timeout.signal,
    });
    const answer = await readJson(response);
    if (!response.ok) {
      const detail = typeof answer?.error === "string" ? `: ${answer.error}` : "";
      throw new OpponentError(`the opponent at ${url} answered ${response.status}${detail}`);
    }
    return answer;
  } catch (error) {
    if (error instanceof OpponentError) throw error;
    if (signal?.aborted) throw error;
    if (timeout.signal.aborted) {
      throw new OpponentError(`the opponent at ${url} did not answer within ${Math.round(timeoutMs / 1000)} s`);
    }
    throw new OpponentError(`could not reach the opponent at ${url} (${error.message})`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forward);
  }
}

function remoteOpponent({ remoteUrl, fetch, timeoutMs = REMOTE_TIMEOUT_MS }) {
  const url = normaliseUrl(remoteUrl);
  return {
    id: REMOTE_ID,
    label: "remote model",
    needs: "url",
    async choose({ engine, signal }) {
      if (!url) throw new OpponentError("enter the remote opponent's url first");
      const request = await engine.call("opponent_request");
      const answer = await postChoose({ url, request, fetch, signal, timeoutMs });
      return answerIndex(answer, request.candidates);
    },
  };
}

// Adding an opponent kind is one entry here: a function from the context
// ({ manifest, remoteUrl, fetch, timeoutMs }) to the opponents it offers.
export const OPPONENT_KINDS = [
  ({ manifest }) => (manifest?.builtins ?? []).map(builtinOpponent),
  (context) => [remoteOpponent(context)],
];

export function buildOpponents(context) {
  return OPPONENT_KINDS.flatMap((kind) => kind(context));
}

// { faction: opponentId } for every seat a bot plays
export function seatTable(seats, human, opponentId) {
  return Object.fromEntries(seats.filter((faction) => faction !== human).map((faction) => [faction, opponentId]));
}

export function opponentFor(opponents, table, faction) {
  const opponent = opponents.find((o) => o.id === table[faction]);
  if (!opponent) throw new OpponentError(`no opponent is seated as ${faction}`);
  return opponent;
}

// ?opponent=<url> preselects the remote opponent
export function remoteUrlFromSearch(search) {
  return normaliseUrl(new URLSearchParams(search).get(OPPONENT_PARAM));
}
