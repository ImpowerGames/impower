import type { ProgramTableExtent, ProgramTableSnapshot } from "./ProgramTable";

export interface TableGrowth {
  readonly strings: readonly string[];
  readonly numbers: readonly number[];
  readonly symbols: readonly string[];
  readonly countIds: readonly number[];
}

type TableLists = Pick<
  ProgramTableSnapshot,
  | "strings"
  | "stringIds"
  | "numbers"
  | "numberIds"
  | "symbols"
  | "symbolIds"
  | "countIds"
>;

const emptyLists = (): TableLists => ({
  strings: [],
  stringIds: new Map(),
  numbers: [],
  numberIds: new Map(),
  symbols: [],
  symbolIds: new Map(),
  countIds: [],
});

const copiedLists = (table: ProgramTableSnapshot): TableLists => ({
  ...emptyLists(),
  strings: table.strings.slice(0, table.extent.strings),
  numbers: table.numbers.slice(0, table.extent.numbers),
  symbols: table.symbols.slice(0, table.extent.symbols),
  countIds: table.countIds.slice(0, table.extent.symbols),
});

const extend = <T>(items: T[], added: readonly T[]): void => {
  for (const item of added) {
    items.push(item);
  }
};

const firstIds = <T>(
  items: readonly T[],
  from: number,
  ids: Map<T, number>,
  indexed: (item: T) => boolean = () => true,
): void => {
  for (let id = from; id < items.length; id += 1) {
    const item = items[id]!;
    if (indexed(item) && !ids.has(item)) {
      ids.set(item, id);
    }
  }
};

const notNegativeZero = (value: number): boolean => !Object.is(value, -0);

export class LoadedTable implements ProgramTableSnapshot {
  readonly strings: string[];
  readonly stringIds: Map<string, number>;
  readonly numbers: number[];
  readonly numberIds: Map<number, number>;
  readonly symbols: string[];
  readonly symbolIds: Map<string, number>;
  readonly countIds: number[];
  readonly extent: ProgramTableExtent;

  constructor(
    lists: TableLists = emptyLists(),
    readonly counted = 0,
    readonly generation = 0,
  ) {
    this.strings = lists.strings;
    this.stringIds = lists.stringIds;
    this.numbers = lists.numbers;
    this.numberIds = lists.numberIds;
    this.symbols = lists.symbols;
    this.symbolIds = lists.symbolIds;
    this.countIds = lists.countIds;
    this.extent = {
      strings: lists.strings.length,
      numbers: lists.numbers.length,
      symbols: lists.symbols.length,
    };
  }

  static grownFrom(
    was: ProgramTableSnapshot,
    growth: TableGrowth,
    counted: number,
    generation: number,
  ): LoadedTable {
    const { extent } = was;
    const appends = was instanceof LoadedTable && was.endsAtItsExtent();
    const lists = appends ? was : copiedLists(was);
    extend(lists.strings, growth.strings);
    extend(lists.numbers, growth.numbers);
    extend(lists.symbols, growth.symbols);
    extend(lists.countIds, growth.countIds);
    firstIds(lists.strings, appends ? extent.strings : 0, lists.stringIds);
    firstIds(
      lists.numbers,
      appends ? extent.numbers : 0,
      lists.numberIds,
      notNegativeZero,
    );
    firstIds(lists.symbols, appends ? extent.symbols : 0, lists.symbolIds);
    return new LoadedTable(lists, counted, generation);
  }

  protected endsAtItsExtent(): boolean {
    return (
      this.strings.length === this.extent.strings &&
      this.numbers.length === this.extent.numbers &&
      this.symbols.length === this.extent.symbols
    );
  }
}
