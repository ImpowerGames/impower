import { type LayoutTreePath } from "@impower/sparkdown/src/compiler/syntax";
import type { ForNode, IfNode, MatchNode } from "@impower/sparkdown/src/compiler/types";
import type { BranchingNode } from "./mountedBranch";
import type { ScopeEnv, ScopeReads } from "./templatedScopes";

export type BranchReads = Pick<
  ScopeReads,
  "bindLoop" | "bindParams" | "forEntries" | "holdEntries" | "quietly" | "releaseEnv" | "selectBranch" | "tracked"
>;

export interface StandingDeps {
  globals: ReadonlySet<string>;
  tables: ReadonlySet<unknown> | "any";
}

export interface BranchChanges {
  globals: readonly string[];
  tables: readonly unknown[];
}

export interface StandingBranch {
  paths: readonly LayoutTreePath[];
  chosen: number | undefined;
  outers: ReadonlyMap<BranchingNode, number | undefined>;
  deps?: StandingDeps;
}

export type BranchPaths = ReadonlyMap<BranchingNode, readonly LayoutTreePath[]>;

interface PathFrame {
  env: ScopeEnv;
  caller?: PathFrame;
}

interface KeptRead {
  value: unknown;
  deps: { globals: ReadonlySet<string>; tables: ReadonlySet<unknown> };
}

export const readsChanged = ({ globals, tables }: StandingDeps, changed: BranchChanges): boolean =>
  changed.globals.some((name) => globals.has(name)) ||
  (tables === "any" ? changed.tables.length > 0 : changed.tables.some((table) => tables.has(table)));

const samePaths = (a: readonly LayoutTreePath[], b: readonly LayoutTreePath[]): boolean =>
  a.length === b.length && a.every((path, index) => path === b[index]);

export const outerBranches = (
  paths: readonly LayoutTreePath[],
  chosenOf: (node: BranchingNode) => { chosen: number | undefined } | undefined,
): StandingBranch["outers"] => {
  const outers = new Map<BranchingNode, number | undefined>();
  for (const step of paths.flat()) {
    if (step.kind === "branch" && !outers.has(step.node)) {
      outers.set(step.node, chosenOf(step.node)?.chosen);
    }
  }
  return outers;
};

class BranchPass {
  readonly read = new Map<BranchingNode, StandingBranch>();

  protected readonly _kept = new Map<object, Map<ScopeEnv, KeptRead>>();

  protected readonly _bound: ScopeEnv[] = [];

  protected readonly _root: PathFrame = { env: {} };

  constructor(
    protected readonly _reads: BranchReads,
    protected readonly _paths: BranchPaths,
    protected readonly _before: ReadonlyMap<BranchingNode, StandingBranch> | undefined,
    protected readonly _changed: BranchChanges,
  ) {}

  branchOf(node: BranchingNode): StandingBranch | undefined {
    const paths = this._paths.get(node);
    const read = this.read.get(node);
    if (read || !paths) {
      return read;
    }
    const outers = outerBranches(paths, (outer) => this.branchOf(outer));
    const known = this._before?.get(node);
    const stands =
      known?.deps !== undefined &&
      samePaths(known.paths, paths) &&
      [...outers].every(([outer, chosen]) => known.outers.get(outer) === chosen) &&
      !readsChanged(known.deps, this._changed);
    const branch = stands ? known : this.evaluated(node, paths, outers);
    this.read.set(node, branch);
    return branch;
  }

  release(): void {
    this._bound.splice(0).forEach((env) => this._reads.releaseEnv(env));
  }

  protected evaluated(
    node: BranchingNode,
    paths: readonly LayoutTreePath[],
    outers: StandingBranch["outers"],
  ): StandingBranch {
    const deps = { globals: new Set<string>(), tables: new Set<unknown>() };
    const once = <T>(at: object, env: ScopeEnv, read: () => T): T => {
      const inEnvs = this._kept.get(at) ?? new Map<ScopeEnv, KeptRead>();
      this._kept.set(at, inEnvs);
      const kept = inEnvs.get(env) ?? this._reads.tracked(read);
      inEnvs.set(env, kept);
      kept.deps.globals.forEach((name) => deps.globals.add(name));
      kept.deps.tables.forEach((table) => deps.tables.add(table));
      return kept.value as T;
    };
    const branchAt = (at: IfNode | MatchNode, env: ScopeEnv): number =>
      once(at, env, () => this._reads.selectBranch(at, env));
    const passesAt = (at: ForNode, env: ScopeEnv): readonly ScopeEnv[] => once(at, env, () => this.passes(at, env));
    const framesAt = (path: LayoutTreePath): PathFrame[] =>
      path.reduce<PathFrame[]>(
        (frames, step) =>
          frames.flatMap((frame): PathFrame[] => {
            switch (step.kind) {
              case "call":
                return [
                  {
                    env: once(step.node, frame.env, () => {
                      const env = this.bound({});
                      this._reads.bindParams(step.component, step.node, frame.env, env);
                      return env;
                    }),
                    caller: frame,
                  },
                ];
              case "slot":
                return frame.caller ? [frame.caller] : [];
              case "branch":
                return (outers.get(step.node) ?? branchAt(step.node, frame.env)) === step.branch ? [frame] : [];
              case "loop": {
                const passes = passesAt(step.node, frame.env);
                return step.empty
                  ? passes.length === 0
                    ? [frame]
                    : []
                  : passes.map((env) => ({ ...frame, env }));
              }
            }
          }),
        [this._root],
      );
    const chosen = new Set(
      paths
        .flatMap(framesAt)
        .map(({ env }) => (node.kind === "for" ? (passesAt(node, env).length > 0 ? 0 : -1) : branchAt(node, env))),
    );
    return { paths, chosen: chosen.size === 1 ? [...chosen][0] : undefined, outers, deps };
  }

  protected passes(node: ForNode, outer: ScopeEnv): readonly ScopeEnv[] {
    const entries = this._reads.forEntries(node, outer);
    const release = this._reads.holdEntries(entries);
    try {
      return entries.map(([key, value]) => {
        const env = this.bound({ ...outer });
        this._reads.bindLoop(node, env, key, value);
        return env;
      });
    } finally {
      release();
    }
  }

  protected bound(env: ScopeEnv): ScopeEnv {
    this._bound.push(env);
    return env;
  }
}

export function standingBranches(
  reads: BranchReads,
  paths: BranchPaths,
  before: ReadonlyMap<BranchingNode, StandingBranch> | undefined,
  changed: BranchChanges,
): ReadonlyMap<BranchingNode, StandingBranch> {
  const pass = new BranchPass(reads, paths, before, changed);
  try {
    reads.quietly(() => [...paths.keys()].forEach((node) => pass.branchOf(node)));
    return pass.read;
  } finally {
    pass.release();
  }
}
