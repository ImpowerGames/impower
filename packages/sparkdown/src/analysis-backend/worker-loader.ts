import { compileAnalysisArtifact } from "./artifact";
import type { AnalysisBackend } from "./contract";
import { createWasmAnalysisBackend, type AnalysisTransport } from "./wasm-adapter";

type AnalysisArtifactBytes = Parameters<typeof compileAnalysisArtifact>[0];

export interface AnalysisLoad {
  bytes: number;
  readMs: number;
  compileMs: number;
}

export interface WorkerAnalysisHost {
  createWorker(): Worker;
  readArtifact(): Promise<AnalysisArtifactBytes>;
}

function workerTransport(worker: Worker, module: WebAssembly.Module): AnalysisTransport {
  worker.postMessage({ module });
  return {
    send: (message) => worker.postMessage(message),
    listen(receive, fail) {
      worker.onmessage = (event) => receive(event.data);
      worker.onerror = (event) => fail(event.message || "The analysis worker failed");
      worker.onmessageerror = () => fail("The analysis worker sent an unreadable message");
    },
    async terminate() {
      worker.terminate();
    },
  };
}

export function createWorkerAnalysisBackend(host: WorkerAnalysisHost): AnalysisBackend & { readonly load?: AnalysisLoad } {
  let loading: Promise<WebAssembly.Module> | undefined;
  let loaded: AnalysisLoad | undefined;
  const read = async () => {
    const started = performance.now();
    const bytes = await host.readArtifact();
    const received = performance.now();
    const module = await compileAnalysisArtifact(bytes);
    loaded = { bytes: bytes.byteLength, readMs: received - started, compileMs: performance.now() - received };
    return module;
  };
  const load = () => {
    loading ??= read().catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
    return loading;
  };
  return {
    get load() {
      return loaded;
    },
    async createProject(configuration, request) {
      const module = await load();
      return createWasmAnalysisBackend(() => workerTransport(host.createWorker(), module)).createProject(configuration, request);
    },
  };
}
