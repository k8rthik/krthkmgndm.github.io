// The turn loop for /tm. It knows the engine's calls and nothing about
// which model plays a seat: bot decisions go to whatever
// getOpponent(faction, view) returns. State is replaced, never mutated, and
// handed to onChange.

export const BOT_PACE_MS = 350;
export const STALE_STATUS = 409;

export const INITIAL_STATE = Object.freeze({ view: null, thinking: null, error: null, busy: false });

function defaultSleep(ms, signal) {
  return new Promise((resolve) => {
    if (ms <= 0 || signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

export function createHarness({ engine, getOpponent, onChange = () => {}, paceMs = BOT_PACE_MS, sleep = defaultSleep }) {
  let state = INITIAL_STATE;
  let turn = new AbortController();

  const set = (patch) => {
    state = Object.freeze({ ...state, ...patch });
    onChange(state);
  };

  // every new game, undo, human move and retry starts a fresh turn; whatever
  // an opponent was still working out for the old one is dropped
  const supersede = () => {
    turn.abort();
    turn = new AbortController();
    return turn.signal;
  };

  const fail = (error) => set({ thinking: null, busy: false, error: error?.message ?? String(error) });

  async function resync(signal) {
    const view = await engine.call("view");
    if (!signal.aborted) set({ view, thinking: null });
  }

  async function botStep(view, signal) {
    const opponent = getOpponent(view.to_move, view);
    set({ thinking: view.to_move, error: null });
    const [index] = await Promise.all([opponent.choose({ view, engine, signal }), sleep(paceMs, signal)]);
    if (signal.aborted) return;
    try {
      const next = await engine.call("play", index, view.version);
      if (!signal.aborted) set({ view: next, thinking: null });
    } catch (error) {
      if (error?.status !== STALE_STATUS) throw error;
      if (!signal.aborted) await resync(signal);
    }
  }

  async function run(signal) {
    try {
      while (!signal.aborted && state.view?.status === "bot") await botStep(state.view, signal);
    } catch (error) {
      if (!signal.aborted) fail(error);
    }
  }

  async function command(act) {
    const signal = supersede();
    set({ busy: true, thinking: null, error: null });
    try {
      const view = await act();
      if (signal.aborted) return;
      set({ view, busy: false });
    } catch (error) {
      if (signal.aborted) return;
      if (error?.status !== STALE_STATUS) return fail(error);
      await resync(signal).catch(fail);
      if (signal.aborted || state.error) return;
      set({ busy: false });
    }
    await run(signal);
  }

  return {
    getState: () => state,
    newGame: (seed, seat) => command(() => engine.call("new_game", seed, seat)),
    undo: () => command(() => engine.call("undo")),
    retry: () => command(() => engine.call("view")),
    play(index) {
      const view = state.view;
      if (view?.status !== "human" || state.busy) return Promise.resolve();
      return command(() => engine.call("play", index, view.version));
    },
    stop: () => turn.abort(),
  };
}
