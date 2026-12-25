import { DeclaredBlocks } from "./DeclaredBlocks";
import { initialReads } from "./InitialReads";
import type { VariableAssignment } from "./VariableAssignment";

type Declared = readonly [key: string, declaration: VariableAssignment];

interface Step {
  readonly index: number;
  readonly entries: Declared[];
  readonly declaration: VariableAssignment;
}

const isStore = (declaration: VariableAssignment): boolean =>
  !declaration.isDefineDeclaration &&
  !declaration.isPropertyDeclaration &&
  !declaration.isPreludeDeclaration &&
  !declaration.structDefinition;

function storesReadBy(
  blocks: DeclaredBlocks,
  stores: ReadonlyMap<string, VariableAssignment>,
): ReadonlySet<VariableAssignment> {
  const read = new Set<VariableAssignment>();
  const readers = [...blocks.all];
  for (let reader = readers.pop(); reader; reader = readers.pop()) {
    if (blocks.runsScript(reader)) return new Set(stores.values());
    for (const { name } of initialReads(reader).references) {
      const store = stores.get(name);
      if (!store || read.has(store)) continue;
      read.add(store);
      for (const global of store.statementGlobals) read.add(global);
      readers.push(store);
    }
  }
  return read;
}

function stepsOf(entries: readonly Declared[]): Step[] {
  const steps: Step[] = [];
  for (const entry of entries) {
    const [, declaration] = entry;
    const [first] = declaration.statementGlobals;
    const last = steps.at(-1);
    if (last && first && last.declaration.statementGlobals[0] === first) last.entries.push(entry);
    else steps.push({ index: steps.length, entries: [entry], declaration });
  }
  return steps;
}

class InitialOrder {
  private readonly _stepOf = new Map<VariableAssignment, Step>();
  private readonly _placed = new Set<Step>();
  private readonly _placing = new Set<Step>();
  private readonly _unplacedBlocks: Set<Step>;

  constructor(
    private readonly _steps: readonly Step[],
    private readonly _blocks: DeclaredBlocks,
    private readonly _stores: ReadonlyMap<string, VariableAssignment>,
  ) {
    for (const step of _steps) {
      for (const [, declaration] of step.entries) this._stepOf.set(declaration, step);
    }
    this._unplacedBlocks = new Set(this.stepsOf(_blocks.all));
  }

  entries(): Declared[] {
    for (const step of this._steps) this.place(step);
    return [...this._placed].flatMap(({ entries }) => entries);
  }

  private place(step: Step): void {
    if (this._placed.has(step)) return;
    this._placing.add(step);
    for (const needed of this.neededBy(step)) this.place(needed);
    const waiting = new Map<Step, boolean>();
    for (const wanted of this.wantedBefore(step)) {
      if (!this.waitsForPlacing(wanted, waiting)) this.place(wanted);
    }
    this._placing.delete(step);
    this._placed.add(step);
    this._unplacedBlocks.delete(step);
  }

  private waitsForPlacing(step: Step, known: Map<Step, boolean>): boolean {
    if (this._placed.has(step)) return false;
    if (this._placing.has(step)) return true;
    const waits = known.get(step) ?? this.needsPlacing(step, known);
    known.set(step, waits);
    return waits;
  }

  private needsPlacing(step: Step, known: Map<Step, boolean>): boolean {
    if (this._blocks.runsScript(step.declaration)) {
      for (const { index } of this._placing) if (index < step.index) return true;
    }
    return this.neededBy(step).some((needed) => this.waitsForPlacing(needed, known));
  }

  private neededBy({ declaration, index }: Step): readonly Step[] {
    if (this._blocks.runsScript(declaration)) return this._steps.slice(0, index);
    const read = initialReads(declaration).references.flatMap(({ name, member }) => {
      const store = this._stores.get(name);
      return [...(store ? [store] : []), ...this._blocks.definitionsOf(name, member)];
    });
    const extended = isStore(declaration) ? [] : this._blocks.extendedBy(declaration);
    return this.stepsOf([...extended, ...read]).filter((needed) => needed.index < index);
  }

  private wantedBefore({ declaration }: Step): readonly Step[] {
    if (!isStore(declaration)) return this.stepsOf(this._blocks.inheritingFrom(declaration));
    if (this._unplacedBlocks.size === 0) return [];
    if (this._blocks.runsScript(declaration)) return [...this._unplacedBlocks];
    return this.stepsOf([...this._blocks.reachedFrom(initialReads(declaration))]);
  }

  private stepsOf(declarations: readonly VariableAssignment[]): Step[] {
    return declarations.map((declaration) => this._stepOf.get(declaration)!).sort((a, b) => a.index - b.index);
  }
}

export function withAmendments(
  declarations: Iterable<Declared>,
  amendments: readonly VariableAssignment[],
  isScriptName: (name: string) => boolean,
): Iterable<Declared> {
  if (amendments.length === 0) return declarations;
  const declared = [...declarations];
  const stores = new Map(declared.filter(([, declaration]) => isStore(declaration)));
  const definitions = declared.flatMap(([, declaration]) => (isStore(declaration) ? [] : [declaration]));
  const blocks = new DeclaredBlocks([...definitions, ...amendments], isScriptName);
  const early = storesReadBy(blocks, stores);
  const isLate = ([, declaration]: Declared): boolean => isStore(declaration) && !early.has(declaration);
  const steps = stepsOf([
    ...declared.filter((entry) => !isLate(entry)),
    ...amendments.map((amendment): Declared => [amendment.variableName, amendment]),
  ]);
  return [...new InitialOrder(steps, blocks, stores).entries(), ...declared.filter(isLate)];
}
