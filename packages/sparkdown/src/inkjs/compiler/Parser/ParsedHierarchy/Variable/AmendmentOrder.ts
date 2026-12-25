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
  private readonly _needed = new Map<Step, readonly Step[]>();
  private readonly _reached = new Map<Step, readonly Step[]>();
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
    this._unplacedBlocks = new Set(this.stepsDeclaring(_blocks.all));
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
    const waits = this._blocks.runsScript(step.declaration)
      ? (block: Step) => this.wouldMissPlacing(block, waiting)
      : (block: Step) => this.waitsForPlacing(block, waiting);
    for (const block of this.reachedBy(step)) {
      if (!this._placed.has(block) && !waits(block)) this.place(block);
    }
    this._placing.delete(step);
    this._placed.add(step);
    this._unplacedBlocks.delete(step);
  }

  private waitsForPlacing(step: Step, known: Map<Step, boolean>): boolean {
    if (this._placed.has(step)) return false;
    if (this._placing.has(step)) return true;
    const waits =
      known.get(step) ??
      (this.isHeldBehindPlacing(step) || this.neededBy(step).some((needed) => this.waitsForPlacing(needed, known)));
    known.set(step, waits);
    return waits;
  }

  private wouldMissPlacing(block: Step, known: Map<Step, boolean>): boolean {
    const visited = new Set<Step>();
    const misses = (step: Step): boolean => {
      if (this._placed.has(step) || visited.has(step)) return false;
      if (this._placing.has(step)) return true;
      const answer = known.get(step);
      if (answer !== undefined) return answer;
      visited.add(step);
      const missed =
        this.isHeldBehindPlacing(step) || this.neededBy(step).some(misses) || this.missableBy(step).some(misses);
      if (missed) known.set(step, true);
      return missed;
    };
    const missed = misses(block);
    if (!missed) for (const step of visited) known.set(step, false);
    return missed;
  }

  private isHeldBehindPlacing({ declaration, index }: Step): boolean {
    return this._blocks.runsScript(declaration) && [...this._placing].some((placing) => placing.index < index);
  }

  private neededBy(step: Step): readonly Step[] {
    const known = this._needed.get(step);
    if (known) return known;
    const { declaration, index } = step;
    const needed = this._blocks.runsScript(declaration)
      ? this._steps.slice(0, index)
      : this.stepsDeclaring(this.declarationsNeededBy(declaration)).filter((other) => other.index < index);
    this._needed.set(step, needed);
    return needed;
  }

  private declarationsNeededBy(declaration: VariableAssignment): readonly VariableAssignment[] {
    const read = initialReads(declaration).references.flatMap(({ name, member }) => {
      const store = this._stores.get(name);
      return [...(store ? [store] : []), ...this._blocks.definitionsOf(name, member)];
    });
    return isStore(declaration) ? read : [...this._blocks.extendedBy(declaration), ...read];
  }

  private reachedBy(step: Step): readonly Step[] {
    if (this._unplacedBlocks.size === 0) return [];
    if (!isStore(step.declaration)) {
      return this.stepsDeclaring(this._blocks.builtOnBy(step.declaration)).filter(({ index }) => index < step.index);
    }
    if (this._blocks.runsScript(step.declaration)) return [...this._unplacedBlocks];
    const known = this._reached.get(step);
    if (known) return known;
    const reached = this.stepsDeclaring(
      [...this._blocks.reachedFrom(initialReads(step.declaration))].filter((declaration) => !isStore(declaration)),
    );
    this._reached.set(step, reached);
    return reached;
  }

  private missableBy(step: Step): readonly Step[] {
    const reached = this.reachedBy(step);
    return isStore(step.declaration) ? reached.filter(({ declaration }) => declaration.amends) : reached;
  }

  private stepsDeclaring(declarations: readonly VariableAssignment[]): Step[] {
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
  const blocks = new DeclaredBlocks([...definitions, ...amendments], stores, isScriptName);
  const early = storesReadBy(blocks, stores);
  const isLate = ([, declaration]: Declared): boolean => isStore(declaration) && !early.has(declaration);
  const steps = stepsOf([
    ...declared.filter((entry) => !isLate(entry)),
    ...amendments.map((amendment): Declared => [amendment.variableName, amendment]),
  ]);
  return [...new InitialOrder(steps, blocks, stores).entries(), ...declared.filter(isLate)];
}
