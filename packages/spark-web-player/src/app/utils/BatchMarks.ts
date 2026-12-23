import type { BatchElementsParams } from "@impower/spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";

export interface BatchEntries {
  received: string;
  ready: string;
  fired: string;
  wait: string;
  receivedAt: number;
}

const scriptName = (uri: string): string => {
  const last = uri.split(/[\\/]/).pop() || uri;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};

const timeline = (): Performance | undefined =>
  typeof performance !== "undefined" &&
  typeof performance.mark === "function" &&
  typeof performance.measure === "function"
    ? performance
    : undefined;

const markAt = (perf: Performance, name: string): number =>
  perf.mark(name)?.startTime ?? perf.now();

export class BatchMarks {
  onFired?: () => void;

  protected _count = 0;

  protected _batches = new WeakMap<BatchElementsParams, BatchEntries>();

  protected _fired: BatchEntries[] = [];

  received(params: BatchElementsParams): void {
    const source = params.source;
    const perf = timeline();
    if (!source || !perf) {
      return;
    }
    this._count += 1;
    const label = `${scriptName(source.uri)}:${source.range.start.line + 1} #${this._count}`;
    const received = `batch received ${label}`;
    this._batches.set(params, {
      received,
      ready: `batch ready ${label}`,
      fired: `batch fired ${label}`,
      wait: `batch wait ${label}`,
      receivedAt: markAt(perf, received),
    });
  }

  ready(params: BatchElementsParams): void {
    const entries = this._batches.get(params);
    const perf = timeline();
    if (entries && perf) {
      perf.mark(entries.ready);
    }
  }

  fired(params: BatchElementsParams): void {
    this.onFired?.();
    const entries = this._batches.get(params);
    const perf = timeline();
    if (!entries || !perf) {
      return;
    }
    this._batches.delete(params);
    const end = markAt(perf, entries.fired);
    perf.measure(entries.wait, { start: entries.receivedAt, end });
    this.clear();
    this._fired.push(entries);
  }

  dropped(params: BatchElementsParams): void {
    const entries = this._batches.get(params);
    if (entries) {
      this._batches.delete(params);
      this.forget(entries);
    }
  }

  clear(): void {
    for (const passed of this._fired.splice(0)) {
      this.forget(passed);
    }
  }

  protected forget(entries: BatchEntries): void {
    const perf = timeline();
    if (!perf) {
      return;
    }
    perf.clearMarks(entries.received);
    perf.clearMarks(entries.ready);
    perf.clearMarks(entries.fired);
    perf.clearMeasures(entries.wait);
  }
}
