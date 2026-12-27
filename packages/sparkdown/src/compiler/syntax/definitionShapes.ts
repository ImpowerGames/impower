import type { DefinitionShape } from "../types/definitionTypes";

const isTyped = ({ open }: DefinitionShape): boolean => open === "typed";

export function mergeShapes(a: DefinitionShape | undefined, b: DefinitionShape | undefined): DefinitionShape {
  if (!a || !b) return a ?? b ?? {};
  const keys = a.keys || b.keys ? mergedKeys(a.keys ?? {}, b.keys ?? {}) : undefined;
  const items = a.items || b.items ? mergeShapes(a.items, b.items) : undefined;
  const declares = a.declares === "own" || b.declares === "own" ? "own" : (a.declares ?? b.declares);
  return {
    ...(declares ? { declares } : {}),
    ...(a.open || b.open ? { open: isTyped(a) || isTyped(b) ? "typed" : true } : {}),
    ...(a.precedesOpenMark || b.precedesOpenMark ? { precedesOpenMark: true } : {}),
    ...(keys ? { keys } : {}),
    ...(items ? { items } : {}),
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

export const joinBlockShapes = (earlier: DefinitionShape | undefined, later: DefinitionShape | undefined): DefinitionShape =>
  mergeShapes(earlier && later ? markPreceding(earlier, later) : earlier, later);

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
