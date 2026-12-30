import type { DefinitionShape, WrittenNames } from "../types/definitionTypes";

const isTyped = ({ open }: DefinitionShape): boolean => open === "typed";

const joined = <T>(a: T | undefined, b: T | undefined, join: (a: T, b: T) => T): T | undefined => (a && b ? join(a, b) : (a ?? b));

export const takesAnyName = ({ unknown, kinds }: WrittenNames): boolean => unknown === true && !kinds;

const namesUnder = ({ keys, open }: WrittenNames, key: string): WrittenNames | undefined => (keys && Object.hasOwn(keys, key) ? keys[key] : open);

export const joinNames = (a: WrittenNames | undefined, b: WrittenNames | undefined): WrittenNames | undefined => joined(a, b, mergeNames);

export function mergeNames(a: WrittenNames, b: WrittenNames): WrittenNames {
  if (takesAnyName(a) || takesAnyName(b)) return { unknown: true };
  const named = new Set([...Object.keys(a.keys ?? {}), ...Object.keys(b.keys ?? {})]);
  const keys = a.keys || b.keys ? Object.fromEntries([...named].map((key) => [key, joinNames(namesUnder(a, key), namesUnder(b, key))!])) : undefined;
  const items = joinNames(a.items, b.items);
  const open = joinNames(a.open, b.open);
  const kinds = joined(a.kinds, b.kinds, (a, b) => [...new Set([...a, ...b])]);
  return { ...(kinds ? { unknown: true, kinds } : {}), ...(keys ? { keys } : {}), ...(items ? { items } : {}), ...(open ? { open } : {}) };
}

const mergedMarks = (a: DefinitionShape, b: DefinitionShape): Pick<DefinitionShape, "precedesOpenMark" | "keyed"> => ({
  ...(a.precedesOpenMark || b.precedesOpenMark ? { precedesOpenMark: true } : {}),
  ...(a.keyed || b.keyed ? { keyed: true } : {}),
});

export function mergeShapes(a: DefinitionShape | undefined, b: DefinitionShape | undefined): DefinitionShape {
  if (!a || !b) return a ?? b ?? {};
  const keys = a.keys || b.keys ? mergedKeys(a.keys ?? {}, b.keys ?? {}) : undefined;
  const items = a.items || b.items ? mergeShapes(a.items, b.items) : undefined;
  const written = joined(a.written, b.written, mergeNames);
  const openWritten = joined(a.openWritten, b.openWritten, mergeNames);
  const declares = a.declares === "own" || b.declares === "own" ? "own" : (a.declares ?? b.declares);
  return {
    ...(declares ? { declares } : {}),
    ...(a.open || b.open ? { open: isTyped(a) || isTyped(b) ? "typed" : true } : {}),
    ...mergedMarks(a, b),
    ...(keys ? { keys } : {}),
    ...(items ? { items } : {}),
    ...(written ? { written } : {}),
    ...(openWritten ? { openWritten } : {}),
  };
}

function markPreceding(earlier: DefinitionShape, later: DefinitionShape): DefinitionShape {
  if (!earlier.keys) return earlier;
  const precedes = isTyped(later) && !isTyped(earlier);
  const keys = Object.entries(earlier.keys).map(([key, shape]): [string, DefinitionShape] => {
    const inner = later.keys && Object.hasOwn(later.keys, key) ? markPreceding(shape, later.keys[key]!) : shape;
    return [key, precedes ? { ...inner, precedesOpenMark: true } : inner];
  });
  return { ...earlier, keys: Object.fromEntries(keys) };
}

function withoutLaterTypes(earlier: DefinitionShape, later: DefinitionShape): DefinitionShape {
  const { openWritten, ...rest } = later;
  const kept = isTyped(earlier) ? rest : later;
  if (!later.keys) return kept;
  const keys = Object.entries(later.keys).map(([key, shape]): [string, DefinitionShape] => [
    key,
    earlier.keys && Object.hasOwn(earlier.keys, key) ? withoutLaterTypes(earlier.keys[key]!, shape) : shape,
  ]);
  return { ...kept, keys: Object.fromEntries(keys) };
}

export const joinBlockShapes = (earlier: DefinitionShape | undefined, later: DefinitionShape | undefined): DefinitionShape =>
  earlier && later ? mergeShapes(markPreceding(earlier, later), withoutLaterTypes(earlier, later)) : mergeShapes(earlier, later);

function mergedKeys(
  a: { [key: string]: DefinitionShape },
  b: { [key: string]: DefinitionShape },
): { [key: string]: DefinitionShape } {
  const keys = new Map(Object.entries(a));
  for (const [key, shape] of Object.entries(b)) keys.set(key, mergeShapes(keys.get(key), shape));
  return Object.fromEntries(keys);
}

const isTable = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const fieldShape = (value: unknown): DefinitionShape =>
  isTable(value) && typeof value["$type"] === "string" ? {} : shapeOfValue(value);

const valueShapes = new WeakMap<object, DefinitionShape>();

export function shapeOfValue(value: unknown): DefinitionShape {
  if (value === null || typeof value !== "object") return {};
  const held = valueShapes.get(value);
  if (held) return held;
  let shape: DefinitionShape = {};
  if (Array.isArray(value)) {
    const items = value.map(fieldShape).filter((item) => item.keys || item.items);
    if (items.length > 0) shape = { items: items.reduce(mergeShapes) };
  } else {
    const keys = Object.entries(value)
      .filter(([key]) => !key.startsWith("$"))
      .map(([key, inner]): [string, DefinitionShape] => [key, { ...fieldShape(inner), declares: "own" }]);
    shape = { keys: Object.fromEntries(keys) };
  }
  valueShapes.set(value, shape);
  return shape;
}
