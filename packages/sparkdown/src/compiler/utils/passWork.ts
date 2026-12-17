import type { Tree } from "@lezer/common";
import { topLevelNodes } from "./topLevelNodes";

export type PassWorkUnit =
  | "statements"
  | "top-level nodes"
  | "keys"
  | "files"
  | "marks"
  | "flow runs";

export const FLOW_RUNS = "flowRuns";

export interface PassWork {
  readonly unit: PassWorkUnit;
  evaluated: number;
  reused: number;
  readonly evaluatedIn: Record<string, number>;
}

export type PassWorkReading = Readonly<Record<string, Readonly<PassWork>>>;

export const topLevelNodeCount = (tree: Tree): number =>
  topLevelNodes(tree).length;

export const evaluatedIn = (work: PassWork, uri: string, rows = 1): void => {
  work.evaluated += rows;
  work.evaluatedIn[uri] = (work.evaluatedIn[uri] ?? 0) + rows;
};

export class PassWorkCounter {
  protected _entries = new Map<string, PassWork>();

  begin(): void {
    this._entries = new Map();
  }

  pass(name: string, unit: PassWorkUnit): PassWork {
    let entry = this._entries.get(name);
    if (!entry) {
      entry = { unit, evaluated: 0, reused: 0, evaluatedIn: {} };
      this._entries.set(name, entry);
    } else if (entry.unit !== unit) {
      throw new Error(`Pass ${name} counts ${entry.unit}, not ${unit}`);
    }
    return entry;
  }

  peek(name: string): Readonly<PassWork> | undefined {
    return this._entries.get(name);
  }

  walked(name: string, uri: string, tree: Tree | undefined): void {
    const entry = this.pass(name, "top-level nodes");
    if (tree) evaluatedIn(entry, uri, topLevelNodeCount(tree));
  }

  reading(): PassWorkReading {
    const copy: Record<string, PassWork> = {};
    for (const [name, entry] of this._entries) {
      copy[name] = { ...entry, evaluatedIn: { ...entry.evaluatedIn } };
    }
    return copy;
  }

  swap(entries: Map<string, PassWork>): Map<string, PassWork> {
    const previous = this._entries;
    this._entries = entries;
    return previous;
  }
}

export class TreeIndex<T> {
  protected _kept = new WeakMap<Tree, T>();

  constructor(readonly name: string) {}

  get(work: PassWorkCounter, uri: string, tree: Tree, compute: () => T): T {
    const entry = work.pass(this.name, "top-level nodes");
    const kept = this._kept.get(tree);
    if (kept !== undefined) {
      entry.reused += topLevelNodeCount(tree);
      return kept;
    }
    evaluatedIn(entry, uri, topLevelNodeCount(tree));
    const value = compute();
    this._kept.set(tree, value);
    return value;
  }
}
