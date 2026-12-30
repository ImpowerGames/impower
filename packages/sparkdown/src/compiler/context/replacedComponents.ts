import type { DefinitionAmendment } from "../types/definitionTypes";
import type { StyleTable } from "../types/programTypes";

type Context = { [type: string]: { [name: string]: any } };

const namesIn = (context: Context, type: string): string[] => (Object.hasOwn(context, type) ? Object.keys(context[type] ?? {}) : []);

export function replacedComponents(
  seed: Context,
  contributions: readonly Context[],
  amendments: readonly DefinitionAmendment[],
): ReadonlySet<string> {
  const declared = new Set([
    ...contributions.flatMap((contribution) => namesIn(contribution, "component")),
    ...amendments.flatMap(({ type, name }) => (type === "component" ? [name] : [])),
  ]);
  return new Set(namesIn(seed, "component").filter((name) => !name.startsWith("$") && declared.has(name)));
}

const emptied = new WeakMap<object, Record<string, unknown>>();

const withoutFields = (style: object): Record<string, unknown> => {
  let empty = emptied.get(style);
  if (!empty) {
    empty = Object.fromEntries(Object.entries(style).filter(([key]) => key.startsWith("$")));
    emptied.set(style, empty);
  }
  return empty;
};

export function withoutLooksOf(components: ReadonlySet<string>, styles: StyleTable): StyleTable {
  const names = [...components].filter((name) => Object.hasOwn(styles, name));
  return names.length > 0 ? { ...styles, ...Object.fromEntries(names.map((name) => [name, withoutFields(styles[name]!)])) } : styles;
}
