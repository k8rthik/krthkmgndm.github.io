// Invariants of the real /tm engine bundle in public/tm. Everything there
// except worker.js is written by the bgai repo's tools/build_web_bundle.py
// and never by hand; when this fails after a rebuild, suspect the bundle
// contract (bgai docs/web-play.md) before touching an assertion.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";

const DIR = new URL("../public/tm/", import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, DIR));
const manifest = JSON.parse(read("manifest.json"));
const setups = JSON.parse(read("setups.json"));

const PROTOCOL = 1;
const PLAYERS = 4;
const ROUNDS = 6;

describe("public/tm bundle", () => {
  test("holds exactly the generated files and the hand-written worker", () => {
    assert.deepEqual(fs.readdirSync(DIR).sort(), ["bgai-engine.zip", "manifest.json", "setups.json", "worker.js"]);
  });

  test("the manifest speaks protocol 1 and offers at least one builtin", () => {
    assert.equal(manifest.protocol, PROTOCOL);
    assert.ok(Array.isArray(manifest.builtins) && manifest.builtins.length > 0);
    for (const builtin of manifest.builtins) {
      assert.equal(typeof builtin.id, "string");
      assert.ok(builtin.id.length > 0);
      assert.equal(typeof builtin.label, "string");
      assert.ok(builtin.label.length > 0);
    }
    assert.equal(new Set(manifest.builtins.map((b) => b.id)).size, manifest.builtins.length);
  });

  test("setups.json holds as many tables as the manifest says", () => {
    assert.ok(Array.isArray(setups));
    assert.ok(manifest.setups > 0);
    assert.equal(setups.length, manifest.setups);
  });

  test("every setup seats four distinct factions and has six score tiles", () => {
    for (const setup of setups) {
      assert.equal(setup.player_count, PLAYERS, setup.id);
      assert.equal(setup.factions.length, PLAYERS, setup.id);
      assert.equal(new Set(setup.factions).size, PLAYERS, setup.id);
      assert.equal(setup.score_tiles.length, ROUNDS, setup.id);
      assert.equal(setup.bonus_tiles.length, PLAYERS + 3, setup.id);
    }
    assert.equal(new Set(setups.map((s) => s.id)).size, setups.length);
  });

  test("the manifest's engine id is the zip's sha256, so the three files belong together", () => {
    const digest = crypto.createHash("sha256").update(read("bgai-engine.zip")).digest("hex");
    assert.equal(manifest.engine, digest.slice(0, 12));
  });

  test("the zip is committed despite the *.zip ignore", () => {
    const ignore = fs.readFileSync(new URL("../.gitignore", import.meta.url), "utf8");
    assert.ok(ignore.split("\n").includes("!public/tm/bgai-engine.zip"));
  });
});
