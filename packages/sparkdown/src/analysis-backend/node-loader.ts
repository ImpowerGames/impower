import { Worker } from "node:worker_threads";
import { createWasmAnalysisBackend, type AnalysisTransport } from "./wasm-adapter";
export function createNodeAnalysisBackend(workerUrl = new URL("./node-worker.mjs", import.meta.url)) {
  return createWasmAnalysisBackend((): AnalysisTransport => {
    const worker = new Worker(workerUrl);
    return {
      send: message => worker.postMessage(message),
      listen(receive, fail) { worker.on("message", receive); worker.on("error", e => fail(e.message)); worker.on("exit", code => { if (code) fail(`Analysis worker exited ${code}`); }); },
      async terminate() { await worker.terminate(); },
    };
  });
}
