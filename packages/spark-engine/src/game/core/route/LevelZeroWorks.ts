import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import { chunkOfAddress } from "@impower/sparkdown/src/program/ProgramChunk";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import type {
  LevelZeroStore,
  LevelZeroWork,
} from "@impower/sparkdown/src/route";
import type { Vm } from "@impower/sparkdown/src/vm";
import type { ProgramView } from "../program/ProgramView";
import { levelZeroHolds } from "../utils/routeResume";

const LEVEL_ZERO_WORKS = 2;

export class LevelZeroWorks implements LevelZeroStore {
  protected readonly _vm: Pick<Vm, "releaseSnapshot">;

  protected readonly _view: ProgramView;

  protected _works = new Map<string, LevelZeroWork>();

  protected _root?: ProgramRoot;

  protected _changeId?: number;

  constructor(vm: Pick<Vm, "releaseSnapshot">, view: ProgramView) {
    this._vm = vm;
    this._view = view;
  }

  find(key: string): LevelZeroWork | undefined {
    return this.held().get(key);
  }

  keep(work: LevelZeroWork): void {
    const works = this.held();
    const replaced = works.get(work.key);
    if (replaced && replaced !== work) {
      this.release(replaced);
    }
    works.delete(work.key);
    works.set(work.key, work);
    for (const [key, evicted] of works) {
      if (works.size <= LEVEL_ZERO_WORKS) {
        break;
      }
      works.delete(key);
      this.release(evicted);
    }
  }

  reaches(from: string, to: ProgramAddress, pins: string): boolean {
    const chunk = chunkOfAddress(to);
    for (const work of this.held().values()) {
      if (work.from === from && work.pins === pins && !work.chunks.has(chunk)) {
        return true;
      }
    }
    return false;
  }

  protected held(): Map<string, LevelZeroWork> {
    const root = this._view.root;
    const changes = this._view.program.changes;
    if (this._root !== root || this._changeId !== changes?.id) {
      const before = this._root;
      for (const [key, work] of this._works) {
        if (
          !before ||
          !levelZeroHolds(work, before, root, changes, this._changeId)
        ) {
          this._works.delete(key);
          this.release(work);
        }
      }
      this._root = root;
      this._changeId = changes?.id;
    }
    return this._works;
  }

  protected release(work: LevelZeroWork): void {
    for (const snapshot of work.snapshots) {
      this._vm.releaseSnapshot(snapshot);
    }
  }
}
