import type { CompiledDirective, CompiledTag } from "../display/storyParts";
import { byteStringText } from "./luauBytes";
import type { PackedString } from "./packedProgram";
import type { ProgramTableExtent, ProgramTableSnapshot } from "./ProgramTable";

export interface TableGrowth {
  readonly strings: readonly PackedString[];
  readonly numbers: readonly number[];
  readonly symbols: readonly string[];
  readonly tags: readonly CompiledTag[];
  readonly directives: readonly CompiledDirective[];
  readonly countIds: readonly number[];
}

type TableLists = Pick<
  ProgramTableSnapshot,
  | "strings"
  | "stringIds"
  | "byteStrings"
  | "byteStringIds"
  | "numbers"
  | "numberIds"
  | "symbols"
  | "symbolIds"
  | "tags"
  | "tagIds"
  | "directives"
  | "directiveIds"
  | "countIds"
>;

const emptyLists = (): TableLists => ({
  strings: [],
  stringIds: new Map(),
  byteStrings: new Map(),
  byteStringIds: new Map(),
  numbers: [],
  numberIds: new Map(),
  symbols: [],
  symbolIds: new Map(),
  tags: [],
  tagIds: new Map(),
  directives: [],
  directiveIds: new Map(),
  countIds: [],
});

const copiedLists = (table: ProgramTableSnapshot): TableLists => ({
  ...emptyLists(),
  strings: table.strings.slice(0, table.extent.strings),
  byteStrings: new Map(
    [...table.byteStrings].filter(([id]) => id < table.extent.strings),
  ),
  numbers: table.numbers.slice(0, table.extent.numbers),
  symbols: table.symbols.slice(0, table.extent.symbols),
  tags: table.tags.slice(0, table.extent.tags),
  directives: table.directives.slice(0, table.extent.directives),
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

const extendStrings = (
  lists: TableLists,
  added: readonly PackedString[],
): void => {
  for (const item of added) {
    if (typeof item === "string") {
      lists.strings.push(item);
    } else {
      lists.byteStrings.set(lists.strings.length, item);
      lists.strings.push(byteStringText(item));
    }
  }
};

const firstStringIds = (lists: TableLists, from: number): void => {
  for (let id = from; id < lists.strings.length; id += 1) {
    const key = lists.strings[id]!;
    const ids = lists.byteStrings.has(id) ? lists.byteStringIds : lists.stringIds;
    if (!ids.has(key)) {
      ids.set(key, id);
    }
  }
};

const firstJsonIds = <T>(items: readonly T[], from: number, ids: Map<string, number>): void => {
  for (let id = from; id < items.length; id += 1) {
    const key = JSON.stringify(items[id]);
    if (!ids.has(key)) {
      ids.set(key, id);
    }
  }
};

const notNegativeZero = (value: number): boolean => !Object.is(value, -0);

export class LoadedTable implements ProgramTableSnapshot {
  readonly strings: string[];
  readonly stringIds: Map<string, number>;
  readonly byteStrings: Map<number, Uint8Array>;
  readonly byteStringIds: Map<string, number>;
  readonly numbers: number[];
  readonly numberIds: Map<number, number>;
  readonly symbols: string[];
  readonly symbolIds: Map<string, number>;
  readonly tags: CompiledTag[];
  readonly tagIds: Map<string, number>;
  readonly directives: CompiledDirective[];
  readonly directiveIds: Map<string, number>;
  readonly countIds: number[];
  readonly extent: ProgramTableExtent;

  constructor(
    lists: TableLists = emptyLists(),
    readonly counted = 0,
    readonly generation = 0,
  ) {
    this.strings = lists.strings;
    this.stringIds = lists.stringIds;
    this.byteStrings = lists.byteStrings;
    this.byteStringIds = lists.byteStringIds;
    this.numbers = lists.numbers;
    this.numberIds = lists.numberIds;
    this.symbols = lists.symbols;
    this.symbolIds = lists.symbolIds;
    this.tags = lists.tags;
    this.tagIds = lists.tagIds;
    this.directives = lists.directives;
    this.directiveIds = lists.directiveIds;
    this.countIds = lists.countIds;
    this.extent = {
      strings: lists.strings.length,
      numbers: lists.numbers.length,
      symbols: lists.symbols.length,
      tags: lists.tags.length,
      directives: lists.directives.length,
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
    extendStrings(lists, growth.strings);
    extend(lists.numbers, growth.numbers);
    extend(lists.symbols, growth.symbols);
    extend(lists.tags, growth.tags);
    extend(lists.directives, growth.directives);
    extend(lists.countIds, growth.countIds);
    firstStringIds(lists, appends ? extent.strings : 0);
    firstIds(
      lists.numbers,
      appends ? extent.numbers : 0,
      lists.numberIds,
      notNegativeZero,
    );
    firstIds(lists.symbols, appends ? extent.symbols : 0, lists.symbolIds);
    firstJsonIds(lists.tags, appends ? extent.tags : 0, lists.tagIds);
    firstJsonIds(lists.directives, appends ? extent.directives : 0, lists.directiveIds);
    return new LoadedTable(lists, counted, generation);
  }

  protected endsAtItsExtent(): boolean {
    return (
      this.strings.length === this.extent.strings &&
      this.numbers.length === this.extent.numbers &&
      this.symbols.length === this.extent.symbols &&
      this.tags.length === this.extent.tags &&
      this.directives.length === this.extent.directives
    );
  }
}
