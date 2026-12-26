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
  private readonly _order: Step[] = [];
  private readonly _placing = new Set<Step>();
  private readonly _unplacedBlocks: Set<Step>;
  private _changers: readonly Step[] | null = null;
  private readonly _amendments: readonly Step[];

  constructor(
    private readonly _steps: readonly Step[],
    private readonly _blocks: DeclaredBlocks,
    private readonly _runs: InitialRuns,
    private readonly _names: StoryNames,
  ) {
    for (const step of _steps) {
      for (const [, declaration] of step.entries) this._stepOf.set(declaration, step);
    }
    this._unplacedBlocks = new Set(this.stepsDeclaring(_blocks.all));
    this._amendments = _steps.filter(({ declaration }) => declaration.amends);
  }

  private get changers(): readonly Step[] {
    this._changers ??= this._steps.filter((step) => this.isChanger(step));
    return this._changers;
  }

  private isChanger({ declaration }: Step): boolean {
    return this._runs.runsUnnamed(declaration) || initialReads(declaration).changes !== null;
  }

  private isAppliedLast({ declaration }: Step): boolean {
    return !!declaration.amends && this._runs.readsAny(declaration);
  }

  private placeOf({ declaration }: Step): number {
    return this._names.placeOf(declaration) ?? -1;
  }

  movesBlocks(): boolean {
    return this._steps.some(
      (step) => isStore(step.declaration) && this.reachedBy(step).some(({ index }) => index > step.index),
    );
  }

  entries(): Declared[] {
    const changing = this._amendments.filter((step) => this.isChanger(step) && !this.isAppliedLast(step));
    for (const step of this._steps) {
      while (changing.length > 0 && this.placeOf(changing[0]!) < this.placeOf(step)) this.place(changing.shift()!);
      this.place(step, true);
    }
    return this._order.flatMap(({ entries }) => entries);
  }

  private place(step: Step, followsAllAbove = false): void {
    if (this._placed.has(step)) return;
    this._placing.add(step);
    if (!followsAllAbove) for (const needed of this.neededBy(step)) this.place(needed);
    for (const block of [...this.amendmentsReadingAbove(step), ...this.amendmentsSettledBefore(step)]) {
      if (!this._placed.has(block) && !this.waitsForPlacing(block, new Map())) this.place(block);
    }
    const waiting = new Map<Step, boolean>();
    const waits = this._runs.runsUnnamed(step.declaration)
      ? (block: Step) => this.wouldMissPlacing(block, waiting)
      : (block: Step) => this.waitsForPlacing(block, waiting);
    const reached =
      followsAllAbove && !isStore(step.declaration) ? this.amendmentsReachedBy(step) : this.reachedBy(step);
    for (const block of reached) {
      if (!this._placed.has(block) && !waits(block)) this.place(block);
    }
    this._placing.delete(step);
    this._placed.add(step);
    this._order.push(step);
    this._unplacedBlocks.delete(step);
    for (const block of this.amendmentsUndoneBy(step)) {
      this._placed.delete(block);
      this._unplacedBlocks.add(block);
    }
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
    const needed =
      this._runs.runsUnnamed(declaration) && !declaration.amends
        ? this._steps.slice(0, index)
        : inOrder([
            ...this.stepsDeclaring(this.declarationsNeededBy(declaration)),
            ...this.settledAbove(step),
          ]).filter((other) => other.index < index);
    this._needed.set(step, needed);
    return needed;
  }

  private settledAbove(step: Step): readonly Step[] {
    if (!this._runs.runOf(step.declaration)) return [];
    if (!step.declaration.amends) return this.changers;
    const place = this.placeOf(step);
    const settled = this._runs.runsUnnamed(step.declaration)
      ? this._steps.filter((other) => !other.declaration.amends || this.isChanger(other))
      : this.changers;
    return settled.filter((other) => this.placeOf(other) < place);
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
    if (isStore(step.declaration)) return this.blocksReachedBy(step);
    return [
      ...this.stepsDeclaring(this._blocks.builtOnBy(step.declaration)).filter(({ index }) => index < step.index),
      ...this.amendmentsReachedBy(step),
    ];
  }

  private amendmentsReachedBy(step: Step): readonly Step[] {
    if (this._amendments.length === 0) return [];
    const { references, runsStoryCode } = initialReads(step.declaration);
    if (references.length === 0 && !runsStoryCode) return [];
    return this.blocksReachedBy(step).filter(({ declaration, index }) => {
      if (!declaration.amends) return false;
      if (step.declaration.amends) return index < step.index;
      const defined = this._blocks.firstDefinitionOfSame(declaration);
      return defined === declaration || this._stepOf.get(defined)!.index < step.index;
    });
  }

  private blocksReachedBy(step: Step): readonly Step[] {
    const known = this._reached.get(step);
    if (known) return known;
    const named = this._runs.reachedBy(step.declaration);
    const candidates = this._runs.readsAny(step.declaration)
      ? this._blocks.all
      : [...named].filter((declaration) => !isStore(declaration));
    const reached = this.stepsDeclaring(
      candidates.filter((block) => {
        const isKept = block.amends
          ? this._runs.changedBy(step.declaration).named.has(block)
          : this.isDefinedAbove(step, block);
        return (named.has(block) && !isKept) || !this.isChangedOnTheWay(step, block);
      }),
    );
    this._reached.set(step, reached);
    return reached;
  }

  private isDefinedAbove({ index }: Step, block: VariableAssignment): boolean {
    return this._stepOf.get(this._blocks.firstDefinitionOfSame(block))!.index < index;
  }

  private isChangedOnTheWay(step: Step, block: VariableAssignment): boolean {
    const start = this.placeOf(step);
    const end = this.placeOf(this._stepOf.get(block)!);
    return this.changers.some(
      (changer) =>
        !this.isAppliedLast(changer) &&
        this.placeOf(changer) >= start &&
        this.placeOf(changer) < end &&
        this.changes(changer, block),
    );
  }

  private changes({ declaration }: Step, block: VariableAssignment): boolean {
    const { isAny, declarations } = this._runs.changedBy(declaration);
    if (isAny) return true;
    if (declarations.size === 0) return false;
    if (declarations.has(block)) return true;
    for (const reached of this._runs.reachedBy(block)) if (declarations.has(reached)) return true;
    return false;
  }

  private amendmentsReadingAbove({ declaration, index }: Step): readonly Step[] {
    if (!declaration.amends) return [];
    return this._amendments.filter(
      (block) =>
        block.index < index && !this._placed.has(block) && this._runs.reachedBy(block.declaration).has(declaration),
    );
  }

  private amendmentsSettledBefore(step: Step): readonly Step[] {
    if (this._amendments.length === 0 || !this.isChanger(step)) return [];
    const place = this.placeOf(step);
    return this._amendments.filter((block) => this.placeOf(block) < place && this.changes(step, block.declaration));
  }

  private amendmentsUndoneBy(step: Step): readonly Step[] {
    if (this._amendments.length === 0 || !this.isChanger(step)) return [];
    const place = this.placeOf(step);
    const { isAny, declarations } = this._runs.changedBy(step.declaration);
    return this._amendments.filter(
      (block) =>
        this._placed.has(block) &&
        this.placeOf(block) > place &&
        (isAny || declarations.has(block.declaration)) &&
        !this.isChanger(block) &&
        !this._runs.runOf(block.declaration),
    );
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
  const steps = stepsOf([
    ...declared,
    ...amendments.map((amendment): Declared => [amendment.variableName, amendment]),
  ]);
  const order = new InitialOrder(steps, blocks, new InitialRuns(blocks, names), names);
  return amendments.length > 0 || order.movesBlocks() ? order.entries() : declared;
}
