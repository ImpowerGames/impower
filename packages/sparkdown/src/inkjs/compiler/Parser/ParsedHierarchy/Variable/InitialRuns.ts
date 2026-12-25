import { CHANGED_ARGUMENT } from "../../../../../program/stdlib/changedArguments";
import { isStdLibConstantName, isStdLibFunctionName } from "../../../../../program/stdlib/StdLibSignatures";
import type { FlowBase } from "../Flow/FlowBase";
import { functionReadsOf, type Changes, type Reference } from "../Flow/FunctionReads";
import { CallChanges } from "./CallChanges";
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

const ANY_TABLE_REACHED: Changes = {
  names: [],
  tables: [],
  parameters: [],
  self: false,
  isUntraced: true,
  anyTableReached: true,
};

const changesGiven = ({ parameters, self, isUntraced }: Changes): boolean => parameters.length > 0 || self || isUntraced;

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
  private readonly _callChanges: CallChanges;

  constructor(
    private readonly _blocks: DeclaredBlocks,
    private readonly _names: StoryNames,
  ) {
    this._callChanges = new CallChanges(_blocks, _names);
  }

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
    let isAny = !!run?.isUnread;
    for (const { names, tables, anyTableReached } of changes) {
      isAny ||= tables.some(({ name }) => name === GLOBALS_TABLE);
      for (const name of names) this._blocks.declarationsNamed({ name }).forEach((named) => declarations.add(named));
      for (const table of tables) {
        for (const changed of this._blocks.declarationsNamed(table)) {
          const { reached, readsAny } = this.follow(changed);
          isAny ||= readsAny;
          declarations.add(changed);
          reached.forEach((held) => declarations.add(held));
        }
      }
      if (!anyTableReached) continue;
      const { reached, readsAny } = this.follow(declaration);
      isAny ||= readsAny;
      reached.forEach((held) => declarations.add(held));
    }
    return { isAny, declarations, named: this.changedItself(declaration) };
  }

  private changedItself(declaration: VariableAssignment): ReadonlySet<VariableAssignment> {
    const run = this.follow(declaration);
    const { calls, callsValues, changes: own } = initialReads(declaration);
    const byCalls = this._callChanges.of(calls);
    const held = callsValues || byCalls.callsValues ? run.changes : [];
    const tables = [...(own?.tables ?? []), ...byCalls.tables, ...held.flatMap((changes) => changes.tables)];
    const isUntraced = !!own?.isUntraced || byCalls.isUntraced || held.some(changesGiven);
    return new Set([
      ...tables.flatMap((table) => this._blocks.declarationsNamed(table)),
      ...(isUntraced ? run.touched : []),
    ]);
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
