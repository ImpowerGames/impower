import { ownEntry } from "../../../core/utils/ownEntry";

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) {
    return false;
  }
  if (Array.isArray(a)) {
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => sameValue(v, b[i]))
    );
  }
  if (Array.isArray(b)) {
    return false;
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return (
    keys.length === Object.keys(y).length &&
    keys.every((k) => Object.hasOwn(y, k) && sameValue(x[k], y[k]))
  );
}

export const changedKeys = (a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined): string[] =>
  [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].filter(
    (key) => !sameValue(ownEntry(a, key), ownEntry(b, key)),
  );

export const changedEntries = (a: readonly string[] = [], b: readonly string[] = []): string[] => [
  ...a.filter((entry) => !b.includes(entry)),
  ...b.filter((entry) => !a.includes(entry)),
];
