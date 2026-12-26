import type { SourceSpan, StructSource } from "../lower/define/structSource";
import { MORPH_OWN_FIELDS } from "./morphSchema";
import { isRecord } from "./morphValidationRules";

export type UnreadPath = readonly string[];

export interface UnreadField {
  path: UnreadPath;
  span: SourceSpan;
}

export function unreadFields(
  struct: object,
  sources: { get(obj: object): StructSource | undefined },
  path: UnreadPath = [],
): UnreadField[] {
  const found = (sources.get(struct)?.unread ?? []).map(({ key, span }) => ({
    path: key === undefined ? path : [...path, key],
    span,
  }));
  for (const [key, value] of Object.entries(struct)) {
    if (value && typeof value === "object") found.push(...unreadFields(value, sources, [...path, key]));
  }
  return found;
}

const startsWith = (path: UnreadPath, start: UnreadPath): boolean => start.every((key, i) => path[i] === key);

export const isUnread = (unread: readonly UnreadPath[], ...path: string[]): boolean =>
  unread.some((entry) => startsWith(path, entry));

export const holdsUnread = (unread: readonly UnreadPath[], ...path: string[]): boolean =>
  unread.some((entry) => startsWith(path, entry) || startsWith(entry, path));

export const posesUnread = (unread: readonly UnreadPath[]): boolean =>
  unread.some(([field, , group, key]) => field === "keyframes" && group !== "offset" && (key === undefined || key === "state"));

export const startUnread = (unread: readonly UnreadPath[]): boolean =>
  posesUnread(unread) || unread.some(([field, , group]) => field === "keyframes" && group === "offset");

export const playsOnUnread = (unread: readonly UnreadPath[]): boolean =>
  posesUnread(unread) ||
  isUnread(unread, "timing", "trigger") ||
  ["rest", "when", "unless"].some((field) => holdsUnread(unread, field));

function replaces(struct: Record<string, unknown>, path: UnreadPath): boolean {
  let current: unknown = struct;
  for (const key of path) {
    if (!isRecord(current)) return true;
    if (!Object.hasOwn(current, key)) return false;
    current = current[key];
  }
  return !isRecord(current);
}

export const inheritUnread = (
  base: readonly UnreadPath[],
  struct: Record<string, unknown>,
  unread: readonly UnreadPath[],
): UnreadPath[] => [...base.filter((path) => !replaces(struct, path)), ...unread];

export const withoutMorphOwnUnread = (unread: readonly UnreadPath[]): UnreadPath[] =>
  unread.filter(([field]) => field === undefined || !MORPH_OWN_FIELDS.has(field));
