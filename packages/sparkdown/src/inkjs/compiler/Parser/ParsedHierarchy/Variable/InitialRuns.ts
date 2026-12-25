import { isStdLibConstantName, isStdLibFunctionName } from "../../../../../program/stdlib/StdLibSignatures";
import type { FlowBase } from "../Flow/FlowBase";
import { functionReadsOf, type Reference } from "../Flow/FunctionReads";
import type { DeclaredBlocks } from "./DeclaredBlocks";
import { initialReads } from "./InitialReads";
import type { VariableAssignment } from "./VariableAssignment";

export interface StoryNames {
  declaresVariable(name: string): boolean;
  flowNamed(name: string): FlowBase | undefined;
}

export interface InitialRun {
  readonly touched: ReadonlySet<VariableAssignment>;
  readonly reached: ReadonlySet<VariableAssignment>;
  readonly writes: ReadonlySet<VariableAssignment>;
  readonly namesAll: boolean;
}

const UNNAMEABLE_LIBRARIES: ReadonlySet<string> = new Set(["buffer", "coroutine", "count", "debug", "task"]);

const UNNAMEABLE_FUNCTIONS: ReadonlySet<string> = new Set([
  "collectgarbage",
  "display",
  "gcinfo",
  "getfenv",
  "iinstances",
  "instances",
  "loadstring",
  "math.randomseed",
  "print",
  "require",
  "setfenv",
  "warn",
]);

function readsNoStoryName({ name, member }: Reference): boolean {
  const path = member ? `${name}.${member}` : name;
  if (UNNAMEABLE_LIBRARIES.has(name) || UNNAMEABLE_FUNCTIONS.has(path)) return false;
  return isStdLibFunctionName(path) || isStdLibConstantName(path);
}

class RunFollower {
  readonly touched = new Set<VariableAssignment>();
  readonly reached = new Set<VariableAssignment>();
  readonly writes = new Set<VariableAssignment>();
  namesAll = true;
  private readonly _flows = new Set<string>();

  constructor(
    private readonly _blocks: DeclaredBlocks,
    private readonly _names: StoryNames,
  ) {}

  follow(declaration: VariableAssignment): InitialRun {
    const { references, flows } = initialReads(declaration);
    for (const reference of references) this.declarationsNamed(reference).forEach((read) => this.touched.add(read));
    this.reach(references, flows);
    return this;
  }

  private declarationsNamed({ name, member }: Reference): readonly VariableAssignment[] {
    const store = this._blocks.stores.get(name);
    return [...(store ? [store] : []), ...this._blocks.blocksRead(name, member)];
  }

  private reach(references: readonly Reference[], flows: Iterable<string>): void {
    for (const reference of references) {
      for (const declaration of this.declarationsNamed(reference)) {
        if (this.reached.has(declaration)) continue;
        this.reached.add(declaration);
        const held = initialReads(declaration);
        this.reach(held.references, held.flows);
      }
      if (this._names.flowNamed(reference.name)?.isFunction) this.enter(reference.name);
    }
    for (const flow of flows) this.enter(flow);
  }

  private enter(name: string): void {
    if (this._flows.has(name)) return;
    this._flows.add(name);
    const flow = this._names.flowNamed(name);
    if (flow && !flow.isFunction) return;
    const reads = flow && functionReadsOf(flow._loweredFrom ?? flow);
    if (!reads?.namesAll) this.namesAll = false;
    if (!reads) return;
    for (const reference of reads.references) {
      const read = this.declarationsNamed(reference);
      read.forEach((declaration) => this.touched.add(declaration));
      this.namesAll &&=
        read.length > 0 ||
        !!reference.mayBeLocal ||
        !!this._names.flowNamed(reference.name)?.isFunction ||
        readsNoStoryName(reference);
    }
    for (const written of reads.writes) {
      const store = this._blocks.stores.get(written);
      if (store && !store.isConstantDeclaration) this.writes.add(store);
      else this.namesAll = false;
    }
    this.reach(reads.references, []);
  }
}

const NO_STORES: ReadonlySet<VariableAssignment> = new Set();

export class InitialRuns {
  private readonly _followed = new Map<VariableAssignment, InitialRun>();
  private readonly _runs = new Map<VariableAssignment, InitialRun | null>();
  private readonly _storesTouched = new Map<VariableAssignment, ReadonlySet<VariableAssignment>>();

  constructor(
    private readonly _blocks: DeclaredBlocks,
    private readonly _names: StoryNames,
  ) {}

  runOf(declaration: VariableAssignment): InitialRun | null {
    const known = this._runs.get(declaration);
    if (known !== undefined) return known;
    const run = this.runsScript(declaration) ? this.follow(declaration) : null;
    this._runs.set(declaration, run);
    return run;
  }

  runsUnnamed(declaration: VariableAssignment): boolean {
    return this.runOf(declaration)?.namesAll === false;
  }

  writesOf(declaration: VariableAssignment): ReadonlySet<VariableAssignment> {
    return this.runOf(declaration)?.writes ?? NO_STORES;
  }

  storesTouchedBy(declaration: VariableAssignment): ReadonlySet<VariableAssignment> {
    const known = this._storesTouched.get(declaration);
    if (known) return known;
    const { stores } = this._blocks;
    const run = this.runOf(declaration);
    const touched = new Set(
      run
        ? [...run.touched].filter((read) => stores.get(read.variableName) === read)
        : initialReads(declaration).references.flatMap(({ name }) => stores.get(name) ?? []),
    );
    this._storesTouched.set(declaration, touched);
    return touched;
  }

  reachedBy(declaration: VariableAssignment): ReadonlySet<VariableAssignment> {
    return this.follow(declaration).reached;
  }

  private follow(declaration: VariableAssignment): InitialRun {
    const known = this._followed.get(declaration);
    if (known) return known;
    const followed = new RunFollower(this._blocks, this._names).follow(declaration);
    this._followed.set(declaration, followed);
    return followed;
  }

  private runsScript(declaration: VariableAssignment): boolean {
    const { runsStoryCode, calledLibraries, makesInstances } = initialReads(declaration);
    return (
      runsStoryCode ||
      [...calledLibraries].some(
        (name) => this._names.declaresVariable(name) || !!this._names.flowNamed(name)?.isFunction,
      ) ||
      (makesInstances && [...this.reachedBy(declaration)].some((reached) => initialReads(reached).statesInit))
    );
  }
}
