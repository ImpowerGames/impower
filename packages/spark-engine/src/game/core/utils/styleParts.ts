import { parseStyleSubject, readSelectorPath, subjectsAlong } from "@impower/sparkdown/src/compiler/syntax";

type Block = Record<string, unknown>;

export interface StylePart {
  targets: readonly (readonly string[])[];
  block: Block;
}

const isObject = (value: unknown): value is Block => value !== null && typeof value === "object" && !Array.isArray(value);

export const isInnerBlock = (value: unknown): value is Block => isObject(value) && !("$name" in value);

const subjectsAt = (name: string, keys: readonly string[]) =>
  subjectsAlong(readSelectorPath(keys) ?? [], name).map(parseStyleSubject);

export const innerTargets = (name: string, keys: readonly string[]): string[][] | undefined => {
  const outer = Math.max(...subjectsAt(name, keys.slice(0, -1)).map(({ compounds }) => compounds.length));
  const inner = subjectsAt(name, keys);
  return inner.some(({ compounds }) => compounds.length > outer)
    ? inner.map(({ compounds }) => compounds.at(-1) ?? [])
    : undefined;
};

const hasConditions = (key: string): boolean => {
  const reading = readSelectorPath([key])?.[0];
  return (
    !reading ||
    reading.atRules.length > 0 ||
    reading.gameWideStates.length > 0 ||
    reading.items.some((item) => /[:[]/.test(item))
  );
};

const readParts = (name: string, style: Block): StylePart[] => {
  const parts: StylePart[] = [];
  const cut = (block: Block, keys: readonly string[], conditioned: boolean): Block => {
    const own: Block = {};
    for (const [key, inner] of Object.entries(block)) {
      if (!isInnerBlock(inner)) {
        own[key] = inner;
        continue;
      }
      const path = [...keys, key];
      const targets = innerTargets(name, path);
      if (!targets) {
        own[key] = cut(inner, path, true);
        continue;
      }
      const under = conditioned || hasConditions(key);
      const part = cut(inner, path, under);
      parts.push({ targets, block: under ? { [key]: part } : part });
    }
    return own;
  };
  const own = cut(style, [], false);
  return [{ targets: [[name]], block: own }, ...parts];
};

const partsCache = new WeakMap<object, Map<string, readonly StylePart[]>>();

export const styleParts = (styles: Record<string, unknown>, name: string): readonly StylePart[] => {
  const style = name && !name.startsWith("$") && Object.hasOwn(styles, name) ? styles[name] : undefined;
  if (!isObject(style)) {
    return [];
  }
  let cache = partsCache.get(style);
  if (!cache) {
    cache = new Map();
    partsCache.set(style, cache);
  }
  let parts = cache.get(name);
  if (!parts) {
    parts = readParts(name, style);
    cache.set(name, parts);
  }
  return parts;
};
