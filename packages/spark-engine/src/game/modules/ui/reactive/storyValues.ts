import { sameShownParts } from "@impower/sparkdown/src/display/storyParts";
import type { Argument, Deps, TableId, ValueRef } from "@impower/sparkdown/src/vm";

export type ReactiveEnv = Record<string, unknown>;

export type ReactiveDeps = { globals: Set<string>; tables: Set<TableId> };

export type StoryRef = Extract<ValueRef, { kind: "table" | "function" }>;

export type StoryTextRef = Extract<ValueRef, { kind: "text" }>;

const kindOf = (value: unknown): unknown =>
  typeof value === "object" && value !== null ? (value as ValueRef).kind : undefined;

export const isStoryTextRef = (value: unknown): value is StoryTextRef => kindOf(value) === "text";

export const isStoryRef = (value: unknown): value is StoryRef => {
  const kind = kindOf(value);
  return kind === "table" || kind === "function";
};

export const noDeps = (): ReactiveDeps => ({ globals: new Set(), tables: new Set() });

export const depsOf = (deps: Deps): ReactiveDeps => ({
  globals: new Set(deps.globals),
  tables: new Set(deps.tables),
});

export const refKey = (ref: StoryRef): bigint =>
  ref.kind === "table" ? BigInt(ref.table) * 2n : BigInt(ref.function) * 2n + 1n;

export const sameResult = (a: unknown, b: unknown): boolean =>
  isStoryRef(a) && isStoryRef(b)
    ? refKey(a) === refKey(b)
    : isStoryTextRef(a) && isStoryTextRef(b)
      ? sameShownParts(a.text, b.text)
      : a === b;

export const resultOf = (ref: ValueRef | undefined): unknown =>
  ref === undefined ? null : ref.kind === "value" ? ref.value : ref;

export const argumentOf = (value: unknown): Argument =>
  typeof value === "object" && value !== null
    ? (value as Argument)
    : {
        kind: "value",
        value:
          typeof value === "boolean" || typeof value === "number" || typeof value === "string"
            ? value
            : null,
      };

