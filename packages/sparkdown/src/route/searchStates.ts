import { START_FLOW_NAME } from "../compiler/types/programAddress";
import type { SnapshotId, Vm } from "../vm";
import type { RouteStart, SearchState } from "./routeTypes";

const RELEASE_BATCH = 64;

export class SearchStates {
  protected readonly _held = new Map<SnapshotId, number>();

  protected readonly _releasing: SnapshotId[] = [];

  constructor(
    protected readonly _vm: Vm,
    protected readonly _within: string | undefined,
  ) {}

  protected release(state: SearchState): void {
    this._releasing.push(state);
    if (this._releasing.length >= Math.max(RELEASE_BATCH, this._held.size)) {
      this.flush();
    }
  }

  protected flush(): void {
    for (const state of this._releasing) {
      this._vm.releaseSnapshot(state);
    }
    this._releasing.length = 0;
  }

  fork(): { state: SearchState; key: string } {
    const state = this._vm.capture("delta");
    this._held.set(state, 0);
    const digest = this._vm.snapshotDigest(state, {
      counts: "ahead",
      ...(this._within !== undefined ? { within: this._within } : {}),
    });
    return { state, key: digest ?? String(state) };
  }

  hold(state: SearchState): void {
    const holders = this._held.get(state);
    if (holders !== undefined) {
      this._held.set(state, holders + 1);
    }
  }

  drop(state: SearchState): void {
    const holders = this._held.get(state);
    if (holders === undefined) {
      return;
    }
    if (holders > 1) {
      this._held.set(state, holders - 1);
      return;
    }
    this._held.delete(state);
    this.release(state);
  }

  settle(state: SearchState): void {
    if (this._held.get(state) === 0) {
      this._held.delete(state);
      this.release(state);
    }
  }

  hand(states: Iterable<SearchState>): void {
    for (const state of states) {
      this._held.delete(state);
    }
  }

  restore(state: SearchState): void {
    if (!this._vm.restore(state).ok) {
      throw new Error(
        "A search node's snapshot names a position the program does not hold.",
      );
    }
  }

  releaseAll(): void {
    this.flush();
    for (const state of this._held.keys()) {
      this._vm.releaseSnapshot(state);
    }
    this._held.clear();
  }
}

export const enterStart = (vm: Vm, from: string, start?: RouteStart): void => {
  if (start) {
    start.enter(vm);
    return;
  }
  if (!vm.standing().untouched) {
    vm.reset();
  }
  if (from !== START_FLOW_NAME) {
    const started = vm.start({ kind: "flow", name: from });
    if (!started.ok) {
      throw new Error(`Path not found: '${from}'`);
    }
  }
};
