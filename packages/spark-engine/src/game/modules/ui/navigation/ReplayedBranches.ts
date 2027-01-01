import { componentArguments, layoutStreams, templatedPaths, type LayoutTreePath } from "@impower/sparkdown/src/compiler/syntax";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { hashText } from "@impower/sparkdown/src/morph/hash";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { VmBindingRuntime } from "../reactive/VmBindingRuntime";
import type { SavedBranch, UIStateStore } from "../state/UIStateStore";
import type { BranchingNode } from "../utils/mountedBranch";
import {
  outerBranches,
  readsChanged,
  standingBranches,
  type BranchPaths,
  type BranchReads,
  type StandingBranch,
} from "../utils/standingBranches";
import { streamKey } from "../utils/streamTemplate";
import { showingName } from "./layoutPaths";
import type { OpenShowings } from "./OpenShowings";

export interface ReplayedBranchParts {
  readonly store: Pick<UIStateStore, "state">;
  readonly showings: Pick<OpenShowings, "showingsAfter">;
  readonly bindings: Pick<VmBindingRuntime, "restoreChanges" | "takeChanges">;
  readonly reads: BranchReads;
}

const UNREAD_KEYS: ReadonlySet<string> = new Set(["children", "else", "exprId", "span"]);

const sourceOf = (written: unknown): string =>
  JSON.stringify(written, (key, value) => (UNREAD_KEYS.has(key) && !(value as { kind?: string } | undefined)?.kind ? undefined : value));

const pathSource = (path: LayoutTreePath): unknown[] =>
  path.map((step) =>
    step.kind === "call"
      ? [componentArguments(step.node), step.component.params]
      : step.kind === "branch"
        ? [step.node, step.branch]
        : step.kind === "loop"
          ? [step.node, step.empty]
          : step.kind,
  );

export interface ReplayedBranchPort {
  sparkle(): SparkProgram["sparkle"] | undefined;
  functionsSource(): string;
}

export class ReplayedBranches {
  protected _standing = new Map<string, ReadonlyMap<BranchingNode, StandingBranch>>();

  protected _changes: ReturnType<VmBindingRuntime["takeChanges"]>[] = [];

  protected _sources = new Map<string, string>();

  protected _resumed = false;

  protected _outdated = false;

  constructor(
    protected readonly _parts: ReplayedBranchParts,
    protected readonly _port: ReplayedBranchPort,
  ) {}

  get outdated(): boolean {
    return this._outdated;
  }

  follow(instructions: readonly LayoutInstruction[] = []): void {
    const { showings, bindings, reads } = this._parts;
    const changed = bindings.takeChanges();
    if (changed.globals.length > 0 || changed.tables.length > 0) {
      this._changes.push(changed);
    }
    const resumed = this._resumed ? this._standing : undefined;
    this._resumed = false;
    this._standing = new Map([
      ...(resumed ?? []),
      ...showings
        .showingsAfter(instructions)
        .filter((showing) => !resumed?.has(showing))
        .map((showing) => {
          const known = this._standing.get(showing);
          return [showing, standingBranches(reads, this.standingPaths(showing), known, changed)] as const;
        }),
    ]);
  }

  loaded(): void {
    this._changes = [];
    this._resumed = true;
    const { store, showings } = this._parts;
    const saved = store.state.replayedBranches ?? {};
    this._standing.clear();
    this._outdated = false;
    for (const showing of new Set([...Object.keys(saved), ...showings.showingsAfter([])])) {
      const branches = Object.hasOwn(saved, showing) ? saved[showing] : undefined;
      if (!branches && this.lineRegions(showing).size === 0) {
        continue;
      }
      if (branches?.source === this.writtenSource(showing)) {
        this._standing.set(showing, this.restored(showing, branches.branches));
      } else {
        this._outdated = true;
      }
    }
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
    this._sources.clear();
    this._resumed = false;
    this._outdated = false;
    delete this._parts.store.state.replayedBranches;
  }

  save(): void {
    const { store, bindings } = this._parts;
    const saved = [...this._standing].filter(([showing]) => this.lineRegions(showing).size > 0);
    if (saved.length === 0) {
      delete store.state.replayedBranches;
      return;
    }
    const changed = bindings.takeChanges();
    bindings.restoreChanges(changed);
    store.state.replayedBranches = Object.fromEntries(
      saved.map(([showing, branches]) => [
        showing,
        {
          source: this.writtenSource(showing),
          branches: [...this.lineRegions(showing).keys()].map((node): SavedBranch | null => {
            const branch = branches.get(node);
            if (!branch) {
              return null;
            }
            const { chosen, deps } = branch;
            return {
              ...(chosen === undefined ? {} : { chosen }),
              ...(!deps || readsChanged(deps, changed)
                ? {}
                : { globals: [...deps.globals], ...(deps.tables === "any" || deps.tables.size > 0 ? { tables: true } : {}) }),
            };
          }),
        },
      ]),
    );
  }

  protected restored(
    showing: string,
    saved: readonly (SavedBranch | null)[],
  ): ReadonlyMap<BranchingNode, StandingBranch> {
    const nodes = [...this.lineRegions(showing).keys()];
    const chosen = new Map(nodes.map((node, index) => [node, saved[index] ?? undefined]));
    return new Map(
      [...this.standingPaths(showing)].flatMap(([node, paths]) => {
        const branch = chosen.get(node);
        if (!branch) {
          return [];
        }
        const { globals, tables } = branch;
        const outers = outerBranches(paths, (outer) => {
          const around = chosen.get(outer);
          return around && { chosen: around.chosen };
        });
        const deps = globals && { globals: new Set(globals), tables: tables ? ("any" as const) : new Set() };
        return [[node, { paths, chosen: branch.chosen, outers, deps }] as const];
      }),
    );
  }

  protected lineRegions(showing: string) {
    return templatedPaths(this._port.sparkle(), showingName(showing)).lineRegions as ReadonlyMap<
      BranchingNode,
      ReturnType<typeof templatedPaths>["lineRegions"] extends ReadonlyMap<object, infer Regions> ? Regions : never
    >;
  }

  protected standingPaths(showing: string): BranchPaths {
    const entries = this._parts.store.state.streams;
    const streams = layoutStreams(this._port.sparkle(), showingName(showing));
    return new Map(
      [...this.lineRegions(showing)].map(([node, regions]) => [
        node,
        regions.flatMap(({ path, template }) => {
          const held =
            !template ||
            entries?.[streamKey(showing, streams.indexOf(template.owner))]?.entries?.some(
              (entry) => entry.template === template.index,
            );
          return held ? [path] : [];
        }),
      ]),
    );
  }

  protected writtenSource(showing: string): string {
    const name = showingName(showing);
    const known = this._sources.get(name);
    if (known !== undefined) {
      return known;
    }
    const regions = [...this.lineRegions(showing)].map(([node, lines]) => [
      node,
      lines.map(({ path }) => pathSource(path)),
    ]);
    const written = sourceOf(regions);
    const source = hashText(written.includes("(") ? written + this._port.functionsSource() : written);
    this._sources.set(name, source);
    return source;
  }
}
