"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { WORKER_URL, createEngine } from "./engine.js";
import { INITIAL_STATE, createHarness } from "./harness.js";
import { REMOTE_ID, buildOpponents, opponentFor, remoteUrlFromSearch, seatTable } from "./opponents.js";
import { seatArgument } from "./derive.js";

const SEED_LIMIT = 1000000;
export const DEFAULT_SEAT = "0";

export const randomSeed = () => Math.floor(Math.random() * SEED_LIMIT);
export const parseSeed = (text) => (/^\d{1,9}$/.test(text.trim()) ? Number(text.trim()) : null);

// The engine worker and the harness for the lifetime of the page.
function useEngine(getOpponent) {
  const [stage, setStage] = useState({ name: "runtime", error: null });
  const [manifest, setManifest] = useState(null);
  const [game, setGame] = useState(INITIAL_STATE);
  const engineRef = useRef(null);
  const harnessRef = useRef(null);

  useEffect(() => {
    const engine = createEngine({
      createWorker: () => new Worker(WORKER_URL, { type: "module" }),
      onStage: (name, detail) => setStage({ name, error: detail ?? null }),
    });
    engineRef.current = engine;
    harnessRef.current = createHarness({ engine, getOpponent, onChange: setGame });
    engine.ready.then(setManifest, () => {});
    return () => {
      harnessRef.current.stop();
      engine.terminate();
    };
  }, [getOpponent]);

  return { stage, manifest, game, engineRef, harnessRef };
}

// Everything the page knows that is not presentation: the loaded engine,
// the previewed table, who sits where, and the running game.
export function useSession() {
  const liveRef = useRef({ opponents: [], opponentId: null });
  const getOpponent = useCallback((faction, view) => {
    const { opponents, opponentId } = liveRef.current;
    return opponentFor(opponents, seatTable(view.game.seats, view.game.human, opponentId), faction);
  }, []);
  const { stage, manifest, game, engineRef, harnessRef } = useEngine(getOpponent);
  const [table, setTable] = useState(null);
  const [seed, setSeed] = useState("");
  const [seat, setSeat] = useState(DEFAULT_SEAT);
  const [opponentId, setOpponentId] = useState(null);
  const [remoteUrl, setRemoteUrl] = useState("");

  const { view } = game;
  const playing = Boolean(view && view.status !== "idle");
  const opponents = useMemo(
    () => buildOpponents({ manifest, remoteUrl, fetch: (...args) => fetch(...args) }),
    [manifest, remoteUrl],
  );
  liveRef.current = { opponents, opponentId };

  const deal = useCallback(async (text) => {
    setSeed(text);
    const number = parseSeed(text);
    if (number != null) setTable(await engineRef.current.call("preview", number));
  }, [engineRef]);

  const start = useCallback(
    (number, seatValue) => harnessRef.current.newGame(number, seatArgument(seatValue)),
    [harnessRef],
  );

  useEffect(() => {
    if (!manifest) return;
    const url = remoteUrlFromSearch(window.location.search);
    setRemoteUrl(url);
    setOpponentId(url ? REMOTE_ID : `builtin:${manifest.builtins[0].id}`);
  }, [manifest]);

  // the first game is dealt once an opponent has been seated
  const seatedOnce = opponentId != null;
  useEffect(() => {
    if (!seatedOnce) return;
    const first = randomSeed();
    deal(String(first)).then(() => start(first, DEFAULT_SEAT));
  }, [seatedOnce, deal, start]);

  useEffect(() => {
    if (harnessRef.current?.getState().error) harnessRef.current.retry();
  }, [opponentId, harnessRef]);

  const asked = playing && view.status === "bot" ? opponents.find((o) => o.id === opponentId) : null;

  return {
    stage, manifest, table, game, playing, opponents, asked,
    seed, seat, setSeat, opponentId, setOpponentId, remoteUrl, setRemoteUrl,
    deal,
    start,
    play: (index) => harnessRef.current.play(index),
    undo: () => harnessRef.current.undo(),
    retry: () => harnessRef.current.retry(),
  };
}
