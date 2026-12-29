import { compileAnalysisArtifact } from "./artifact";
import type { AnalysisBackend } from "./contract";
import { createWasmAnalysisBackend, type AnalysisTransport } from "./wasm-adapter";

const EDITOR_START_DEADLINE_MS = 10_000;

type AnalysisArtifactBytes = Parameters<typeof compileAnalysisArtifact>[0];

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

export function createWorkerAnalysisBackend(host: WorkerAnalysisHost): AnalysisBackend {
  let loading: Promise<WebAssembly.Module> | undefined;
  const read = async () => compileAnalysisArtifact(await host.readArtifact());
  const load = () => {
    loading ??= read().catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
    return loading;
  };
  return {
    async createProject(configuration, request) {
      const module = await load();
      return createWasmAnalysisBackend(() => workerTransport(host.createWorker(), module), EDITOR_START_DEADLINE_MS).createProject(configuration, request);
    },
  };
}
