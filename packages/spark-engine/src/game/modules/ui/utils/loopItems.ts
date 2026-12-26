import type { ForNode } from "@impower/sparkdown/src/compiler/types";
import { isStoryRef, isStoryTextRef, refKey } from "../reactive/storyValues";

export type LoopEntry = readonly [key: unknown, value: unknown];

export interface LoopItemsState {
  next: number;
  order: Record<string, number[]>;
}

interface Walk {
  given: readonly number[];
  met: number[];
}

export class LoopItems {
  protected _numbers = new Map<bigint, number>();

  protected _next = 1;

  protected _walk?: Walk;

  constructor(protected _text: (value: unknown) => string) {}

  passes(node: ForNode, entries: readonly LoopEntry[], again: () => readonly LoopEntry[]): string[] {
    if (node.bindings.length > 1) {
      return entries.map(([key]) => `|#${String(key)}`);
    }
    let repeated: readonly LoopEntry[] | undefined;
    return entries.map(([key, value], index) => {
      if (!isStoryRef(value)) {
        return `|${JSON.stringify(isStoryTextRef(value) ? this._text(value) : value) ?? "nil"}`;
      }
      const ref = refKey(value);
      if (!this._numbers.has(ref)) {
        const same = (repeated ??= again())[index]?.[1];
        if (!isStoryRef(same) || refKey(same) !== ref) {
          return `|#${String(key)}`;
        }
      }
      return `|@${this.numberOf(ref)}`;
    });
  }

  walk(work: () => void, given: readonly number[] = []): number[] {
    const outer = this._walk;
    const walk: Walk = { given, met: [] };
    this._walk = walk;
    try {
      work();
    } finally {
      this._walk = outer;
    }
    return walk.met;
  }

  keep(met: ReadonlySet<number>): void {
    for (const [ref, number] of this._numbers) {
      if (!met.has(number)) {
        this._numbers.delete(ref);
      }
    }
  }

  get next(): number {
    return this._next;
  }

  restart(next = 1): void {
    this._numbers.clear();
    this._next = next;
  }

  protected numberOf(ref: bigint): number {
    const number = this._numbers.get(ref) ?? this._walk?.given[this._walk.met.length] ?? this._next++;
    this._numbers.set(ref, number);
    this._walk?.met.push(number);
    return number;
  }
}
