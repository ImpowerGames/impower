import { CHANGED_ARGUMENT } from "../../../../../program/stdlib/changedArguments";
import { isStdLibConstantName, isStdLibFunctionName } from "../../../../../program/stdlib/StdLibSignatures";
import type { FlowBase } from "../Flow/FlowBase";
import { functionReadsOf, type Changes, type GivenCall, type Reference } from "../Flow/FunctionReads";
import type { DeclaredBlocks } from "./DeclaredBlocks";
import { initialReads } from "./InitialReads";
import type { VariableAssignment } from "./VariableAssignment";

export interface StoryNames {
  declaresVariable(name: string): boolean;
  flowNamed(name: string): FlowBase | undefined;
  placeOf(declaration: VariableAssignment): number | undefined;
}

export interface InitialRun {
  readonly touched: ReadonlySet<VariableAssignment>;
  readonly reached: ReadonlySet<VariableAssignment>;
  readonly namesAll: boolean;
  readonly readsAny: boolean;
  readonly isUnread: boolean;
  readonly changes: readonly Changes[];
}

export interface Changed {
  readonly isAny: boolean;
  readonly declarations: ReadonlySet<VariableAssignment>;
  readonly named: ReadonlySet<VariableAssignment>;
}

interface ChangedIn {
  readonly parameters: Set<number>;
  readonly tables: Set<Reference>;
}

const ANY_TABLE_REACHED: Changes = { names: [], tables: [], parameters: [], anyTableReached: true };

const UNNAMEABLE_LIBRARIES: ReadonlySet<string> = new Set(["buffer", "coroutine", "count", "debug", "task"]);

const UNNAMEABLE_FUNCTIONS: ReadonlySet<string> = new Set([
  "collectgarbage",
  "display",
  "gcinfo",
  "getfenv",
  "iinstances",
  "instances",
  "loadstring",
  "math.random",
  "math.randomseed",
  "print",
  "require",
  "setfenv",
  "warn",
]);

const GLOBALS_TABLE = "_G";

const READS_ANY: ReadonlySet<string> = new Set([GLOBALS_TABLE, "iinstances", "instances"]);

const TOUCHES_NO_VARIABLE: ReadonlySet<string> = new Set([
  "collectgarbage",
  "count",
  "display",
  "gcinfo",
  "math.random",
  "math.randomseed",
  "print",
  "warn",
]);

const pathOf = ({ name, member }: Reference): string => (member ? `${name}.${member}` : name);

function readsNoStoryName(reference: Reference): boolean {
  const path = pathOf(reference);
  if (UNNAMEABLE_LIBRARIES.has(reference.name) || UNNAMEABLE_FUNCTIONS.has(path)) return false;
  return isStdLibFunctionName(path) || isStdLibConstantName(path);
}

class RunFollower {
  readonly touched = new Set<VariableAssignment>();
  readonly reached = new Set<VariableAssignment>();
  readonly changes: Changes[] = [];
  namesAll = true;
  readsAny = false;
  isUnread = false;
  private readonly _flows = new Set<string>();

  constructor(
    private readonly _blocks: DeclaredBlocks,
    private readonly _names: StoryNames,
  ) {}

  follow(declaration: VariableAssignment): InitialRun {
    const { references, flows } = initialReads(declaration);
    for (const reference of references) {
      const read = this.declarationsNamed(reference);
      read.forEach((declaration) => this.touched.add(declaration));
    }
    this.noteHeld(references);
    this.reach(references, flows);
    return this;
  }

  private declarationsNamed(reference: Reference): readonly VariableAssignment[] {
    return this._blocks.declarationsNamed(reference);
  }

  private noteHeld(references: readonly Reference[]): void {
    for (const reference of references) {
      if (this.declarationsNamed(reference).length > 0) continue;
      this.readsAny ||= READS_ANY.has(reference.name);
      if (!CHANGED_ARGUMENT.has(pathOf(reference))) continue;
      this.changes.push(ANY_TABLE_REACHED);
      this.namesAll = false;
    }
  }

  private reach(references: readonly Reference[], flows: Iterable<string>): void {
    for (const reference of references) {
      for (const declaration of this.declarationsNamed(reference)) {
        if (this.reached.has(declaration)) continue;
        this.reached.add(declaration);
        const held = initialReads(declaration);
        this.noteHeld(held.references);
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
    if (!reads || reads.isUnread) this.isUnread = true;
    if (!reads) return;
    this.changes.push(reads.changes);
    for (const reference of reads.references) {
      const read = this.declarationsNamed(reference);
      read.forEach((declaration) => this.touched.add(declaration));
      if (read.length > 0 || this._names.flowNamed(reference.name)?.isFunction || readsNoStoryName(reference)) continue;
      this.namesAll = false;
      if (READS_ANY.has(reference.name)) this.readsAny = true;
      else this.isUnread ||= !TOUCHES_NO_VARIABLE.has(reference.name) && !TOUCHES_NO_VARIABLE.has(pathOf(reference));
    }
    this.reach(reads.references, []);
  }
}

export class InitialRuns {
  private readonly _followed = new Map<VariableAssignment, InitialRun>();
  private readonly _runs = new Map<VariableAssignment, InitialRun | null>();
  private readonly _changed = new Map<VariableAssignment, Changed>();
  private readonly _changedIn = new Map<string, ChangedIn>();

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
    const run = this.runOf(declaration);
    return !!run && (!run.namesAll || run.reached.has(declaration));
  }

  reachedBy(declaration: VariableAssignment): ReadonlySet<VariableAssignment> {
    return this.follow(declaration).reached;
  }

  readsAny(declaration: VariableAssignment): boolean {
    const { readsAny, isUnread } = this.runOf(declaration) ?? this.follow(declaration);
    return readsAny || (isUnread && !!this.runOf(declaration));
  }

  changedBy(declaration: VariableAssignment): Changed {
    const known = this._changed.get(declaration);
    if (known) return known;
    const changed = this.changesOf(declaration);
    this._changed.set(declaration, changed);
    return changed;
  }

  private changesOf(declaration: VariableAssignment): Changed {
    const run = this.runOf(declaration);
    const { changes: own } = initialReads(declaration);
    const changes = [...(run?.changes ?? []), ...(own ? [own] : [])];
    const declarations = new Set<VariableAssignment>();
    const named = new Set<VariableAssignment>();
    let isAny = !!run?.isUnread;
    for (const { names, tables, anyTableReached } of changes) {
      isAny ||= tables.some(({ name }) => name === GLOBALS_TABLE);
      for (const name of names) this._blocks.declarationsNamed({ name }).forEach((named) => declarations.add(named));
      for (const table of tables) {
        for (const changed of this._blocks.declarationsNamed(table)) {
          const { reached, readsAny } = this.follow(changed);
          isAny ||= readsAny;
          named.add(changed);
          declarations.add(changed);
          reached.forEach((held) => declarations.add(held));
        }
      }
      if (!anyTableReached) continue;
      const { reached, readsAny } = this.follow(declaration);
      isAny ||= readsAny;
      reached.forEach((held) => declarations.add(held));
    }
    for (const table of this.changedByCalls(initialReads(declaration).calls).tables) {
      this._blocks.declarationsNamed(table).forEach((changed) => named.add(changed));
    }
    return { isAny, declarations, named };
  }

  private changedByCalls(calls: readonly GivenCall[]): ChangedIn {
    calls.forEach(({ name }) => this.settleChangedIn(name));
    const changed: ChangedIn = { parameters: new Set(), tables: new Set() };
    this.addChangedByCalls(calls, changed);
    return changed;
  }

  private addChangedByCalls(calls: readonly GivenCall[], changed: ChangedIn): void {
    for (const { name, given } of calls) {
      const inner = this._changedIn.get(name)!;
      inner.tables.forEach((table) => changed.tables.add(table));
      for (const position of inner.parameters) {
        const held = given[position];
        if (held && "parameter" in held) changed.parameters.add(held.parameter);
        else if (held) changed.tables.add(held);
      }
    }
  }

  private settleChangedIn(name: string): void {
    if (this._changedIn.has(name)) return;
    const callsIn = new Map<ChangedIn, readonly GivenCall[]>();
    const names = new Set([name]);
    for (const called of names) {
      if (this._changedIn.has(called)) continue;
      const flow = this._names.flowNamed(called);
      const reads = flow?.isFunction ? functionReadsOf(flow._loweredFrom ?? flow) : undefined;
      const changed: ChangedIn = {
        parameters: new Set(reads?.changes.parameters),
        tables: new Set(reads?.changes.tables),
      };
      this._changedIn.set(called, changed);
      callsIn.set(changed, reads?.calls ?? []);
      reads?.calls.forEach((call) => names.add(call.name));
    }
    const count = () => [...callsIn.keys()].reduce((sum, { parameters, tables }) => sum + parameters.size + tables.size, 0);
    for (let before = -1, now = count(); now !== before; before = now, now = count()) {
      callsIn.forEach((calls, changed) => this.addChangedByCalls(calls, changed));
    }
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
