// The page's side of public/tm/worker.js: engine.call(name, ...args) returns
// a promise for the api call's result, and load progress is reported as one
// of LOAD_STAGES. Refusals reject with an EngineError carrying the api's
// HTTP-style status.

export const WORKER_URL = "/tm/worker.js";
export const DOWNLOAD_MB = 12;

export const LOAD_STAGES = {
  runtime: `downloading the Python runtime and the engine (about ${DOWNLOAD_MB} MB on a first visit)`,
  engine: "starting the engine",
  ready: "ready",
  failed: "the engine failed to load",
};

export class EngineError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "EngineError";
    this.status = status;
  }
}

export function createEngine({ createWorker, onStage = () => {} }) {
  const worker = createWorker();
  const pending = new Map();
  let nextId = 1;
  let settleReady;
  const ready = new Promise((resolve, reject) => { settleReady = { resolve, reject }; });

  const failAll = (message) => {
    const error = new EngineError(message, 0);
    onStage("failed", message);
    settleReady.reject(error);
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };

  const settle = ({ id, ok, result, error, status }) => {
    const waiting = pending.get(id);
    if (!waiting) return;
    pending.delete(id);
    if (ok) waiting.resolve(result);
    else waiting.reject(new EngineError(error, status));
  };

  worker.onmessage = ({ data }) => {
    if (data.type === "progress") onStage(data.stage);
    else if (data.type === "failed") failAll(data.error);
    else if (data.type === "ready") {
      onStage("ready");
      settleReady.resolve(data.manifest);
    } else settle(data);
  };
  worker.onerror = (event) => failAll(event?.message || "the engine worker stopped");

  onStage("runtime");

  return {
    ready,
    call(name, ...args) {
      return new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, name, args });
      });
    },
    terminate: () => worker.terminate(),
  };
}
