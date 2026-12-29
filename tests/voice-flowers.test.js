// The gallery's rules. Expected values are written out by hand.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  hashKey, isSameSite, newKey, parseCursor, parseRemoval, parseReplacement, parseShape, visitorOf,
} from "../lib/voiceFlowers.js";

const shape = [0, 1000, 500, 1, 999, 250, 750, 333, 667];
const id = "34439250-ce26-43dc-93a4-a71d6db0c1d6";
const key = "0123456789abcdef".repeat(3);

describe("parseShape", () => {
  test("takes nine whole numbers from 0 to 1000", () => assert.deepEqual(parseShape(shape), shape));
  test("refuses anything else", () => {
    const without = shape.slice(1);
    for (const bad of [null, "x", {}, [], without, [...shape, 1], [1001, ...without], [-1, ...without], [0.5, ...without], ["1", ...without], [null, ...without]]) {
      assert.equal(parseShape(bad), null, JSON.stringify(bad));
    }
  });
});

describe("removing and replacing", () => {
  test("need a real id and key", () => {
    assert.deepEqual(parseRemoval({ id, key, extra: 1 }), { id, key });
    for (const bad of [null, {}, { id }, { key }, { id: "1; drop table flowers", key }, { id, key: "short" }, { id: [id], key }]) assert.equal(parseRemoval(bad), null);
  });
  test("replacing needs a flower too", () => {
    assert.deepEqual(parseReplacement({ id, key, shape }), { id, key, shape });
    assert.equal(parseReplacement({ id, key }), null);
    assert.equal(parseReplacement({ shape }), null);
  });
  test("every new key is different, well formed, and stored only as its hash", () => {
    const a = newKey(), b = newKey();
    assert.notEqual(a, b);
    assert.ok(parseRemoval({ id, key: a }));
    assert.ok(!hashKey(a).includes(a));
  });
});

describe("parseCursor", () => {
  test("no cursor is the first page, digits are a place, and the rest is refused", () => {
    assert.equal(parseCursor(null), null);
    assert.equal(parseCursor("120"), "120");
    for (const bad of ["", "-1", "1.5", "1e9", "x", "1 or 1=1", "9".repeat(16)]) assert.equal(parseCursor(bad), undefined, bad);
  });
});

describe("visitorOf", () => {
  test("is steady for a day, changes the next, and never shows the address", () => {
    const today = visitorOf("203.0.113.7", "2026-12-29", "salt");
    assert.equal(visitorOf("203.0.113.7", "2026-12-29", "salt"), today);
    assert.notEqual(visitorOf("203.0.113.7", "2026-12-30", "salt"), today);
    assert.notEqual(visitorOf("203.0.113.8", "2026-12-29", "salt"), today);
    assert.ok(!today.includes("203"));
  });
});

describe("isSameSite", () => {
  test("only the page's own address counts", () => {
    assert.ok(isSameSite("https://www.keerthik.dev", "www.keerthik.dev"));
    for (const bad of [null, "null", "https://evil.example", "https://www.keerthik.dev.evil.example", "nonsense"]) assert.ok(!isSameSite(bad, "www.keerthik.dev"), String(bad));
  });
});
