import { DeclaredBlocks } from "./DeclaredBlocks";
import { initialReads } from "./InitialReads";
import { InitialRuns, type StoryNames } from "./InitialRuns";
import type { VariableAssignment } from "./VariableAssignment";

type Declared = readonly [key: string, declaration: VariableAssignment];

interface Step {
  readonly index: number;
  readonly entries: Declared[];
  readonly declaration: VariableAssignment;
}

const isStore = (declaration: VariableAssignment): boolean =>
  declaration.isGlobalDeclaration &&
  !declaration.isDefineDeclaration &&
  !declaration.isPropertyDeclaration &&
  !declaration.isPreludeDeclaration &&
  !declaration.structDefinition;

function storesReadBy(
  blocks: DeclaredBlocks,
  runs: InitialRuns,
  stores: ReadonlyMap<string, VariableAssignment>,
): ReadonlySet<VariableAssignment> {
  const read = new Set<VariableAssignment>();
  const readers = [...blocks.all];
  for (let reader = readers.pop(); reader; reader = readers.pop()) {
    if (runs.runOf(reader)) return new Set(stores.values());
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

const inOrder = (steps: readonly Step[]): Step[] => [...new Set(steps)].sort((a, b) => a.index - b.index);

class InitialOrder {
  private readonly _stepOf = new Map<VariableAssignment, Step>();
  private readonly _needed = new Map<Step, readonly Step[]>();
  private readonly _reached = new Map<Step, readonly Step[]>();
  private readonly _placed = new Set<Step>();
  private readonly _placing = new Set<Step>();
  private readonly _unplacedBlocks: Set<Step>;
  private readonly _changers: readonly Step[];

  constructor(
    private readonly _steps: readonly Step[],
    private readonly _blocks: DeclaredBlocks,
    private readonly _runs: InitialRuns,
    private readonly _ordersAmendments: boolean,
  ) {
    for (const step of _steps) {
      for (const [, declaration] of step.entries) this._stepOf.set(declaration, step);
    }
    this._unplacedBlocks = new Set(this.stepsDeclaring(_blocks.all));
    this._changers = _steps.filter(
      ({ declaration }) => _runs.runsUnnamed(declaration) || initialReads(declaration).changesTable,
    );
  }

  entries(): Declared[] {
    for (const step of this._steps) this.place(step, true);
    return [...this._placed].flatMap(({ entries }) => entries);
  }

  private place(step: Step, followsAllAbove = false): void {
    if (this._placed.has(step)) return;
    this._placing.add(step);
    if (!followsAllAbove) for (const needed of this.neededBy(step)) this.place(needed);
    const waiting = new Map<Step, boolean>();
    const waits = this._runs.runsUnnamed(step.declaration)
      ? (block: Step) => this.wouldMissPlacing(block, waiting)
      : (block: Step) => this.waitsForPlacing(block, waiting);
    const reached = followsAllAbove && !isStore(step.declaration) ? [] : this.reachedBy(step);
    for (const block of reached) {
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
    return this._runs.runsUnnamed(declaration) && [...this._placing].some((placing) => placing.index < index);
  }

  private neededBy(step: Step): readonly Step[] {
    const known = this._needed.get(step);
    if (known) return known;
    const { declaration, index } = step;
    const needed = this._runs.runsUnnamed(declaration)
      ? this._steps.slice(0, index)
      : inOrder([
          ...this.stepsDeclaring(this.declarationsNeededBy(declaration)),
          ...(this._runs.runOf(declaration) ? this._changers : []),
        ]).filter((other) => other.index < index);
    this._needed.set(step, needed);
    return needed;
  }

  private declarationsNeededBy(declaration: VariableAssignment): readonly VariableAssignment[] {
    const run = this._runs.runOf(declaration);
    const read = run
      ? [...run.touched].filter(({ amends }) => !amends)
      : initialReads(declaration).references.flatMap(({ name, member }) => {
          const store = this._blocks.stores.get(name);
          return [...(store ? [store] : []), ...this._blocks.definitionsOf(name, member)];
        });
    return isStore(declaration) ? read : [...this._blocks.extendedBy(declaration), ...read];
  }

  private reachedBy(step: Step): readonly Step[] {
    if (this._unplacedBlocks.size === 0) return [];
    if (!isStore(step.declaration)) {
      return this.stepsDeclaring(this._blocks.builtOnBy(step.declaration)).filter(({ index }) => index < step.index);
    }
    if (this._ordersAmendments && this._runs.runsUnnamed(step.declaration)) return [...this._unplacedBlocks];
    const known = this._reached.get(step);
    if (known) return known;
    const blocks = [...this._runs.reachedBy(step.declaration)].filter((declaration) => !isStore(declaration));
    const reached = this.stepsDeclaring(
      this._ordersAmendments ? blocks : blocks.filter((block) => !this.isDefinedAbove(step, block)),
    );
    this._reached.set(step, reached);
    return reached;
  }

  private isDefinedAbove({ index }: Step, block: VariableAssignment): boolean {
    return this._stepOf.get(this._blocks.firstDefinitionOfSame(block))!.index < index;
  }

  private missableBy(step: Step): readonly Step[] {
    const reached = this.reachedBy(step);
    return isStore(step.declaration) ? reached.filter(({ declaration }) => declaration.amends) : reached;
  }

  private stepsDeclaring(declarations: readonly VariableAssignment[]): Step[] {
    return inOrder(declarations.map((declaration) => this._stepOf.get(declaration)!));
  }
}

function hasStoreAboveBlock(declared: readonly Declared[]): boolean {
  const firstStore = declared.findIndex(([, declaration]) => isStore(declaration));
  return firstStore >= 0 && declared.findLastIndex(([, declaration]) => !isStore(declaration)) > firstStore;
}

function readsBlockBelow(steps: readonly Step[], blocks: DeclaredBlocks, runs: InitialRuns): boolean {
  const indexOf = new Map(steps.map(({ declaration, index }) => [declaration, index]));
  return steps.some(
    ({ declaration, index }) =>
      isStore(declaration) &&
      [...runs.reachedBy(declaration)].some(
        (reached) => !isStore(reached) && indexOf.get(blocks.firstDefinitionOfSame(reached))! > index,
      ),
  );
}

export function inSetupOrder(
  declarations: ReadonlyMap<string, VariableAssignment>,
  amendments: readonly VariableAssignment[],
  names: StoryNames,
): Iterable<Declared> {
  const declared = [...declarations].filter(([, declaration]) => declaration.isGlobalDeclaration);
  if (amendments.length === 0 && !hasStoreAboveBlock(declared)) return declared;
  const stores = new Map(declared.filter(([, declaration]) => isStore(declaration)));
  const definitions = declared.flatMap(([, declaration]) => (isStore(declaration) ? [] : [declaration]));
  const blocks = new DeclaredBlocks([...definitions, ...amendments], stores);
  const runs = new InitialRuns(blocks, names);
  if (amendments.length === 0) {
    const steps = stepsOf(declared);
    return readsBlockBelow(steps, blocks, runs) ? new InitialOrder(steps, blocks, runs, false).entries() : declared;
  }
  const early = storesReadBy(blocks, runs, stores);
  const isLate = ([, declaration]: Declared): boolean => isStore(declaration) && !early.has(declaration);
  const steps = stepsOf([
    ...declared.filter((entry) => !isLate(entry)),
    ...amendments.map((amendment): Declared => [amendment.variableName, amendment]),
  ]);
  return [...new InitialOrder(steps, blocks, runs, true).entries(), ...declared.filter(isLate)];
}
