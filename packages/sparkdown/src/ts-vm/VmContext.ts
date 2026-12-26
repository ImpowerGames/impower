import type { Host } from "../vm/Host";
import type { VmCounts } from "../vm/VmRunning";
import { PRNG } from "./PRNG";
import { processHost } from "../program/processHost";
import { silentHost } from "../program/silentHost";

export const PROGRESS_STEPS = 1_024;
export const DECLARATION_STEPS = 10_000_000;

export class VmContext {
  draws = 0;

  seedings = 0;

  ambientReads = 0;

  protected readonly _tableKeys = new WeakMap<object, number>();

  protected _nextTableKey = 1;

  protected readonly _printedIds = new WeakMap<object, number>();

  protected _nextPrintedId = 1;

  protected _host: Host;

  constructor(host: Host = processHost) {
    this._host = host;
  }

  get host(): Host {
    return this._host;
  }

  silenced<R>(run: () => R): R {
    const host = this._host;
    this._host = silentHost(host);
    try {
      return run();
    } finally {
      this._host = host;
    }
  }

  get counts(): VmCounts {
    return { draws: this.draws, ambientReads: this.ambientReads };
  }

  freshSeed(): number {
    return new PRNG(Math.floor(this.host.unixTime() * 1000)).next() % 100;
  }

  tableKey(table: object): number {
    let id = this._tableKeys.get(table);
    if (id === undefined) {
      id = this._nextTableKey++;
      this._tableKeys.set(table, id);
    }
    return id;
  }

  printedId(table: object, counted = true): number {
    if (counted) this.ambientReads += 1;
    let id = this._printedIds.get(table);
    if (id === undefined) {
      id = this._nextPrintedId++;
      this._printedIds.set(table, id);
    }
    return id;
  }

  unixTime(): number {
    this.ambientReads += 1;
    return this.host.unixTime();
  }

  clock(): number {
    this.ambientReads += 1;
    return this.host.clock();
  }

  localOffset(unixTime: number): number {
    this.ambientReads += 1;
    return this.host.localOffset(unixTime);
  }
}
