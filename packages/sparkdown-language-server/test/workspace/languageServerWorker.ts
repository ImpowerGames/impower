import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";
import { MessageConnection } from "@impower/jsonrpc/src/browser/classes/MessageConnection";
import { installSparkdownWorker } from "@impower/sparkdown/src/worker/installSparkdownWorker";
import type { TypeAnalysisOptions } from "@impower/sparkdown/src/worker/installTypeChecks";
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";

export class LoopbackConnection extends MessageConnection {
  peer?: LoopbackConnection;
  protected _listeners = new Set<(e: MessageEvent) => void>();
  private _held?: (() => void)[];

  constructor() {
    super((message) => {
      const copy = structuredClone(message);
      const peer = this.peer;
      const deliver = () => {
        for (const listener of [...(peer?._listeners ?? [])]) {
          listener({ data: copy } as MessageEvent);
        }
      };
      if (this._held) {
        this._held.push(deliver);
      } else {
        setTimeout(deliver, 0);
      }
    });
  }

  hold() {
    this._held ??= [];
  }

  release() {
    const held = this._held ?? [];
    this._held = undefined;
    for (const deliver of held) {
      deliver();
    }
  }

  override addEventListener(_event: "message", listener: (e: MessageEvent) => void) {
    this._listeners.add(listener);
  }

  override removeEventListener(_event: "message", listener: (e: MessageEvent) => void) {
    this._listeners.delete(listener);
  }

  close() {
    this._listeners.clear();
  }
}

export const silentConnection = new Proxy(
  {},
  { get: () => () => ({ dispose() {} }) },
) as never;

const running = new Set<TestWorkspace>();

export class TestWorkspace extends SparkdownLanguageServerWorkspace {
  declare worker: ReturnType<typeof installSparkdownWorker>;
  declare workers: ReturnType<typeof installSparkdownWorker>[];
  declare page: LoopbackConnection;

  protected override keepMatchingRun() {
    const kept = super.keepMatchingRun();
    if (kept) running.add(this);
    return kept;
  }

  endRun() {
    this.dropKeptRun();
    running.delete(this);
  }

  protected get typeAnalysis(): TypeAnalysisOptions | undefined {
    return undefined;
  }

  protected override startCompilerWorker() {
    const page = new LoopbackConnection();
    const worker = new LoopbackConnection();
    page.peer = worker;
    worker.peer = page;
    this.page = page;
    this._compilerChannelConnection = page as never;
    this.worker = installSparkdownWorker(worker, { vmBackend: vmBackendUnderTest, typeAnalysis: this.typeAnalysis });
    (this.workers ??= []).push(this.worker);
    this._initializedCompiler = true;
  }

  async disposeWorkers() {
    this.endRun();
    await Promise.all(this.workers.map(({ typeChecks }) => typeChecks?.dispose()));
  }
}

export function endRuns() {
  for (const workspace of [...running]) workspace.endRun();
}

export const quietly = async <T>(run: () => Promise<T>): Promise<T> => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return await run();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};
