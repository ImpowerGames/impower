import { layoutStreams } from "@impower/sparkdown/src/compiler/syntax";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { VmBindingRuntime } from "../reactive/VmBindingRuntime";
import type { UIStateStore } from "../state/UIStateStore";
import { branchSource, type BranchingNode } from "../utils/mountedBranch";
import { streamKey } from "../utils/streamTemplate";
import type { HasEntry, StandingBranch, TemplatedScopes } from "../utils/templatedScopes";
import { showingName } from "./layoutPaths";
import type { OpenShowings } from "./OpenShowings";

export interface ReplayedBranchParts {
  readonly store: Pick<UIStateStore, "state">;
  readonly showings: Pick<OpenShowings, "showingsAfter">;
  readonly scopes: Pick<TemplatedScopes, "savedBranches" | "standingBranches">;
  readonly bindings: Pick<VmBindingRuntime, "restoreChanges" | "takeChanges">;
}

export class ReplayedBranches {
  protected _standing = new Map<string, ReadonlyMap<BranchingNode, StandingBranch>>();

  protected _changes: ReturnType<VmBindingRuntime["takeChanges"]>[] = [];

  constructor(
    protected readonly _parts: ReplayedBranchParts,
    protected readonly _sparkle: () => SparkProgram["sparkle"],
  ) {}

  follow(instructions: readonly LayoutInstruction[] = []): void {
    const { showings, scopes, bindings } = this._parts;
    const changed = bindings.takeChanges();
    if (changed.globals.length > 0 || changed.tables.length > 0) {
      this._changes.push(changed);
    }
    this._standing = new Map(
      showings
        .showingsAfter(instructions)
        .map((showing) => [
          showing,
          scopes.standingBranches(showing, this._standing.get(showing), changed, this.entriesOf(showing)),
        ]),
    );
    this.save();
  }

  loaded(): void {
    this._changes = [];
    const { store, scopes } = this._parts;
    this._standing = new Map(
      Object.entries(store.state.replayedBranches ?? {}).map(([showing, saved]) => [
        showing,
        scopes.savedBranches(showing, saved, this.entriesOf(showing)),
      ]),
    );
  }

  has(showing: string, node: BranchingNode): boolean {
    return this._standing.get(showing)?.has(node) ?? false;
  }

  branchOf(showing: string, node: BranchingNode): number | undefined {
    return this._standing.get(showing)?.get(node)?.chosen;
  }

  end(): void {
    this._changes.splice(0).forEach((changed) => this._parts.bindings.restoreChanges(changed));
  }

  forget(): void {
    this._standing.clear();
    delete this._parts.store.state.replayedBranches;
  }

  protected save(): void {
    const { state } = this._parts.store;
    const saved = [...this._standing].filter(([, branches]) => branches.size > 0);
    if (saved.length === 0) {
      delete state.replayedBranches;
      return;
    }
    state.replayedBranches = Object.fromEntries(
      saved.map(([showing, branches]) => [
        showing,
        [...branches].map(([node, { chosen }]) => ({ source: branchSource(node), chosen })),
      ]),
    );
  }

  protected entriesOf(showing: string): HasEntry {
    return (owner, template) => {
      const index = layoutStreams(this._sparkle(), showingName(showing)).indexOf(owner);
      const entries = this._parts.store.state.streams?.[streamKey(showing, index)]?.entries ?? [];
      return entries.some((entry) => entry.template === template);
    };
  }
}
