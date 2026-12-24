import { Worker } from "node:worker_threads";
import type { AnalysisBackend } from "../../src/analysis-backend/contract";
import { createWasmAnalysisBackend } from "../../src/analysis-backend/wasm-adapter";

export class HeldAnalysis {
  readonly sent: string[] = [];
  readonly backend: AnalysisBackend;
  started = 0;
  stopped = 0;
  refusal?: string;
  private holding?: string;
  private held: (() => void)[] = [];

  constructor() {
    const backend = createWasmAnalysisBackend(() => this.transport());
    this.backend = {
      createProject: async (configuration, request) => {
        if (this.refusal) throw new Error(this.refusal);
        return backend.createProject(configuration, request);
      },
    };
  }

  hold(operation: string): void {
    this.holding = operation;
  }

  release(): void {
    this.holding = undefined;
    for (const send of this.held.splice(0)) send();
  }

  drop(): void {
    this.holding = undefined;
    this.held = [];
  }

  count(operation: string): number {
    return this.sent.filter((name) => name === operation).length;
  }

  private transport() {
    const worker = new Worker(new URL("../../src/analysis-backend/node-worker.mjs", import.meta.url));
    this.started++;
    return {
      send: (message: unknown) => {
        const { operation } = message as { operation: string };
        this.sent.push(operation);
        if (operation === this.holding) this.held.push(() => worker.postMessage(message));
        else worker.postMessage(message);
      },
      listen(receive: (message: any) => void, fail: (message: string) => void) {
        worker.on("message", receive);
        worker.on("error", (error) => fail(error.message));
      },
      terminate: async () => {
        await worker.terminate();
        this.stopped++;
      },
    };
  }
}
