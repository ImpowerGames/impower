import { functionReadsOf, type FunctionReads, type GivenCall, type Held, type Reference } from "../Flow/FunctionReads";
import type { DeclaredBlocks } from "./DeclaredBlocks";
import { initialReads } from "./InitialReads";
import type { StoryNames } from "./InitialRuns";

interface ChangedIn {
  readonly parameters: Set<number>;
  readonly tables: Set<Reference>;
  self: boolean;
  isUntraced: boolean;
  callsValues: boolean;
}

const changedBy = (reads: FunctionReads | undefined): ChangedIn => ({
  parameters: new Set(reads?.changes.parameters),
  tables: new Set(reads?.changes.tables),
  self: !!reads?.changes.self,
  isUntraced: !!reads?.changes.isUntraced,
  callsValues: !!reads?.callsValues,
});

const sizeOf = ({ parameters, tables, self, isUntraced, callsValues }: ChangedIn): number =>
  parameters.size + tables.size + Number(self) + Number(isUntraced) + Number(callsValues);

function addHeld(held: Held | undefined, changed: ChangedIn): void {
  if (held === null) changed.isUntraced = true;
  else if (held === "self") changed.self = true;
  else if (held === undefined || held === "own") return;
  else if ("parameter" in held) changed.parameters.add(held.parameter);
  else changed.tables.add(held);
}

export class CallChanges {
  private readonly _changedIn = new Map<string, ChangedIn>();
  private _methods: ReadonlyMap<string, readonly string[]> | null = null;

  constructor(
    private readonly _blocks: DeclaredBlocks,
    private readonly _names: StoryNames,
  ) {}

  of(calls: readonly GivenCall[]): Readonly<ChangedIn> {
    this.settle(calls);
    const changed = changedBy(undefined);
    this.add(calls, changed);
    return changed;
  }

  private settle(calls: readonly GivenCall[]): void {
    const callsIn = new Map<ChangedIn, readonly GivenCall[]>();
    const names = new Set(calls.flatMap((call) => this.functionsCalled(call)));
    for (const name of names) {
      if (this._changedIn.has(name)) continue;
      const flow = this._names.flowNamed(name)!;
      const reads = functionReadsOf(flow._loweredFrom ?? flow);
      const changed = changedBy(reads);
      this._changedIn.set(name, changed);
      callsIn.set(changed, reads?.calls ?? []);
      reads?.calls.forEach((call) => this.functionsCalled(call).forEach((called) => names.add(called)));
    }
    const size = () => [...callsIn.keys()].reduce((sum, changed) => sum + sizeOf(changed), 0);
    for (let before = -1, now = size(); now !== before; before = now, now = size()) {
      callsIn.forEach((made, changed) => this.add(made, changed));
    }
  }

  private add(calls: readonly GivenCall[], changed: ChangedIn): void {
    for (const call of calls) {
      const called = this.functionsCalled(call);
      changed.callsValues ||= called.length === 0 && this.callsHeldValue(call);
      for (const name of called) {
        const inner = this._changedIn.get(name)!;
        changed.isUntraced ||= inner.isUntraced;
        changed.callsValues ||= inner.callsValues;
        inner.tables.forEach((table) => changed.tables.add(table));
        inner.parameters.forEach((position) => addHeld(call.given[position], changed));
        if (inner.self) addHeld(call.receiver, changed);
      }
    }
  }

  private callsHeldValue({ name, receiver }: GivenCall): boolean {
    return receiver !== undefined || this._blocks.declarationsNamed({ name }).length > 0;
  }

  private functionsCalled({ name, receiver }: GivenCall): readonly string[] {
    const names = receiver === undefined ? [name] : (this.methods.get(name) ?? []);
    return names.filter((called) => this._names.flowNamed(called)?.isFunction);
  }

  private get methods(): ReadonlyMap<string, readonly string[]> {
    if (this._methods) return this._methods;
    const methods = new Map<string, string[]>();
    for (const declaration of [...this._blocks.all, ...this._blocks.stores.values()]) {
      for (const [name, flow] of initialReads(declaration).methods) {
        const flows = methods.get(name);
        if (flows) flows.push(flow);
        else methods.set(name, [flow]);
      }
    }
    this._methods = methods;
    return methods;
  }
}
