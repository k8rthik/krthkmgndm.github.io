// The /tm opponent seam with an injected engine and fetch.
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
  OPPONENT_KINDS, OpponentError, REMOTE_ID, answerIndex, buildOpponents, normaliseUrl,
  opponentFor, remoteUrlFromSearch, seatTable,
} from "../components/tm/opponents.js";

const MANIFEST = { builtins: [{ id: "greedy", label: "Greedy (one-move lookahead)" }, { id: "random", label: "Random" }] };
const REQUEST = {
  protocol: 1,
  faction: "nomads",
  candidates: [
    { index: 0, move: "pass", text: "Pass" },
    { index: 1, move: "build loc=A4", text: "Build dwelling on A4" },
    { index: 2, move: "burn n1=1", text: "Burn 1 power" },
  ],
};

function recordingEngine(results) {
  const calls = [];
  return { calls, call: async (name, ...args) => { calls.push([name, ...args]); return results[name]; } };
}

const reply = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const remote = (fetch, extra = {}) =>
  buildOpponents({ manifest: MANIFEST, remoteUrl: "http://127.0.0.1:8770/", fetch, ...extra }).find((o) => o.id === REMOTE_ID);
const choose = (opponent, engine = recordingEngine({ opponent_request: REQUEST })) =>
  opponent.choose({ view: {}, engine, signal: new AbortController().signal });

describe("buildOpponents", () => {
  test("one opponent per manifest builtin, then the remote one", () => {
    const opponents = buildOpponents({ manifest: MANIFEST, remoteUrl: "", fetch: null });
    assert.deepEqual(opponents.map((o) => o.id), ["builtin:greedy", "builtin:random", "remote"]);
    assert.deepEqual(opponents.map((o) => o.label), ["greedy (one-move lookahead)", "random", "remote model"]);
    assert.deepEqual(opponents.map((o) => o.needs), [undefined, undefined, "url"]);
  });

  test("a new kind is one registry entry", () => {
    const first = { id: "first", label: "always the first move", choose: async () => 0 };
    OPPONENT_KINDS.push(() => [first]);
    try {
      assert.equal(buildOpponents({ manifest: MANIFEST }).at(-1), first);
    } finally {
      OPPONENT_KINDS.pop();
    }
  });

  test("a builtin asks the engine's builtin_choose with its own id", async () => {
    const engine = recordingEngine({ builtin_choose: 4 });
    const [greedy, random] = buildOpponents({ manifest: MANIFEST });
    assert.equal(await choose(greedy, engine), 4);
    assert.equal(await choose(random, engine), 4);
    assert.deepEqual(engine.calls, [["builtin_choose", "greedy"], ["builtin_choose", "random"]]);
  });
});

describe("remote opponent", () => {
  test("posts the engine's opponent request to <url>/choose and accepts {index}", async () => {
    const sent = [];
    const fetch = async (url, init) => { sent.push([url, init.method, init.headers["Content-Type"], JSON.parse(init.body)]); return reply(200, { index: 2 })(); };
    const engine = recordingEngine({ opponent_request: REQUEST });
    assert.equal(await choose(remote(fetch), engine), 2);
    // the trailing slash of the configured url is dropped
    assert.deepEqual(sent, [["http://127.0.0.1:8770/choose", "POST", "application/json", REQUEST]]);
    assert.deepEqual(engine.calls, [["opponent_request"]]);
  });

  test("accepts {move} by looking the string up in the request's candidates", async () => {
    // "build loc=A4" is the candidate with index 1
    assert.equal(await choose(remote(reply(200, { move: "build loc=A4" }))), 1);
  });

  test("rejects an index outside the offer, at both ends and when not an integer", async () => {
    for (const index of [3, -1, 1.5, "1", null]) {
      await assert.rejects(choose(remote(reply(200, { index }))), OpponentError, `index ${JSON.stringify(index)}`);
    }
  });

  test("rejects a move that was not offered", async () => {
    await assert.rejects(choose(remote(reply(200, { move: "build loc=Z9" }))), /not offered: build loc=Z9/);
  });

  test("rejects an answer with neither field, and a body that is not JSON", async () => {
    await assert.rejects(choose(remote(reply(200, { choice: 1 }))), /neither an index nor a move/);
    const notJson = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("bad"); } });
    await assert.rejects(choose(remote(notJson)), /not a JSON object/);
  });

  test("rejects a non-2xx answer and carries the server's error text", async () => {
    await assert.rejects(
      choose(remote(reply(409, { error: "request does not replay" }))),
      /answered 409: request does not replay/,
    );
    // an index in an error response is not played
    await assert.rejects(choose(remote(reply(500, { index: 0 }))), /answered 500/);
  });

  test("rejects when the server cannot be reached", async () => {
    const down = async () => { throw new TypeError("Failed to fetch"); };
    await assert.rejects(choose(remote(down)), /could not reach the opponent at http:\/\/127\.0\.0\.1:8770 \(Failed to fetch\)/);
  });

  test("rejects after the timeout and aborts the request", async () => {
    let aborted = false;
    const never = (url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => { aborted = true; reject(new DOMException("aborted", "AbortError")); });
    });
    // 20 ms rounds to 0 s in the message
    await assert.rejects(choose(remote(never, { timeoutMs: 20 })), /did not answer within 0 s/);
    assert.equal(aborted, true);
  });

  test("the harness's abort cancels the request without an opponent error", async () => {
    const turn = new AbortController();
    const never = (url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    });
    const pending = remote(never).choose({ view: {}, engine: recordingEngine({ opponent_request: REQUEST }), signal: turn.signal });
    setTimeout(() => turn.abort(), 5);
    await assert.rejects(pending, (error) => error.name === "AbortError" && !(error instanceof OpponentError));
  });

  test("with no url it refuses before asking the engine for anything", async () => {
    const engine = recordingEngine({ opponent_request: REQUEST });
    const opponent = buildOpponents({ manifest: MANIFEST, remoteUrl: "  ", fetch: reply(200, { index: 0 }) }).at(-1);
    await assert.rejects(choose(opponent, engine), /enter the remote opponent's url/);
    assert.deepEqual(engine.calls, []);
  });
});

describe("answerIndex", () => {
  test("index wins when both fields are present", () => {
    assert.equal(answerIndex({ index: 0, move: "burn n1=1" }, REQUEST.candidates), 0);
  });
});

describe("seats", () => {
  test("seatTable maps every seat but the human's", () => {
    assert.deepEqual(seatTable(["witches", "nomads", "giants", "dwarves"], "giants", "builtin:greedy"), {
      witches: "builtin:greedy", nomads: "builtin:greedy", dwarves: "builtin:greedy",
    });
  });

  test("watch mode seats all four", () => {
    assert.equal(Object.keys(seatTable(["witches", "nomads", "giants", "dwarves"], null, "remote")).length, 4);
  });

  test("opponentFor follows the table, so a mixed table works", () => {
    const opponents = buildOpponents({ manifest: MANIFEST, remoteUrl: "", fetch: null });
    const table = { nomads: "builtin:random", giants: "remote" };
    assert.equal(opponentFor(opponents, table, "nomads").id, "builtin:random");
    assert.equal(opponentFor(opponents, table, "giants").id, "remote");
    assert.throws(() => opponentFor(opponents, table, "witches"), /no opponent is seated as witches/);
  });
});

describe("urls", () => {
  test("normaliseUrl trims and drops trailing slashes", () => {
    assert.equal(normaliseUrl(" http://127.0.0.1:8770// "), "http://127.0.0.1:8770");
    assert.equal(normaliseUrl(null), "");
  });

  test("?opponent=<url> is read from the query string", () => {
    assert.equal(remoteUrlFromSearch("?opponent=http%3A%2F%2F127.0.0.1%3A8770%2F&x=1"), "http://127.0.0.1:8770");
    assert.equal(remoteUrlFromSearch("?seed=3"), "");
    assert.equal(remoteUrlFromSearch(""), "");
  });
});
