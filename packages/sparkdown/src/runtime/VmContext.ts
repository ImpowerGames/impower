import type { Host } from "../vm/Host";
import { PRNG } from "./PRNG";
import { processHost } from "./processHost";

export const PROGRESS_STEPS = 1_024;
export const DECLARATION_STEPS = 10_000_000;

export interface VmCounts {
  readonly draws: number;
  readonly ambientReads: number;
}

export class VmContext {
  draws = 0;

  seedings = 0;

  ambientReads = 0;

  protected readonly _tableKeys = new WeakMap<object, number>();

  protected _nextTableKey = 1;

  protected readonly _printedIds = new WeakMap<object, number>();

  protected _nextPrintedId = 1;

  constructor(readonly host: Host = processHost) {}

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
