import { isInputTable, type ProjectReadView, type Table, tableKeyId } from "../contracts";
import { sameContextEntry } from "../../syntax/contextEntries";
import type { KeptShapes, ShapeQuestion, ShapeRead } from "../../typecheck/bridge/definitionShapes";
import { sameJson } from "../inputTables";
import { definitionTypeShape, isRecursiveType, type PropertyTypes } from "./definitionProperties";

export type ShapeSources = Omit<PropertyTypes, "found" | "ownNames">;

type Answers = Readonly<Record<string, (...args: readonly unknown[]) => unknown>>;

const answerTo = (sources: ShapeSources, { isForView, name, args }: ShapeQuestion): unknown => ((isForView ? sources.read : sources) as unknown as Answers)[name]!(...args);

class ShapeReads {
  private readonly asked = new Map<string, ShapeRead>();
  private readonly derived = new Map<string, unknown>();

  constructor(private readonly sources: ShapeSources) {}

  get list(): readonly ShapeRead[] {
    return [...this.asked.values()];
  }

  types(): PropertyTypes {
    const { read, ...written } = this.sources;
    const view: ProjectReadView = { ...this.recorded(read, true), entry: (type, name) => this.ask({ isForView: true, name: "entry", args: [type, name] }, sameContextEntry, `${type}\u0000${name}`), get: (table, key) => this.get(view, table, key) };
    return { ...this.recorded(written, false), read: view, found: new Map(), ownNames: new Map() };
  }

  private recorded<T extends object>(from: T, isForView: boolean): T {
    return Object.fromEntries(Object.keys(from).map((name) => [name, (...args: readonly unknown[]) => this.ask({ isForView, name, args })])) as T;
  }

  private get<Key, Value>(view: ProjectReadView, table: Table<Key, Value>, key: Key): Value {
    const place = `${table.name}\u0000${tableKeyId(key)}`;
    if (isInputTable(table)) return this.ask({ isForView: true, name: "get", args: [table, key] }, table.equal ?? Object.is, place);
    if (!this.derived.has(place)) this.derived.set(place, table.compute(key, view));
    return this.derived.get(place) as Value;
  }

  private ask<T>(question: ShapeQuestion, same: ShapeRead["same"] = sameJson, place = JSON.stringify(question.args)): T {
    const key = `${question.isForView} ${question.name}\u0000${place}`;
    let read = this.asked.get(key);
    if (!read) this.asked.set(key, (read = { ...question, same, answer: answerTo(this.sources, question) }));
    return read.answer as T;
  }
}

const isCurrent = (sources: ShapeSources, read: ShapeRead): boolean => {
  const answer = answerTo(sources, read);
  if (answer !== read.answer && !read.same(read.answer, answer)) return false;
  read.answer = answer;
  return true;
};

export function keptShapeOf(type: string, sources: ShapeSources, kept: KeptShapes): string | undefined {
  const before = kept.get(type);
  if (before?.reads.every((read) => isCurrent(sources, read))) return before.shape;
  const reads = new ShapeReads(sources);
  const types = reads.types();
  const shape = isRecursiveType(types.read, type) ? undefined : definitionTypeShape(types, type);
  kept.set(type, { shape, reads: reads.list });
  return shape;
}
