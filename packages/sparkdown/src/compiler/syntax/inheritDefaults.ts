import { getSparklePropertyName } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import { setStructField } from "../../program/StructDefinition";
import type { ClearedKeys } from "../types/definitionTypes";
import { ResolvedContextValue } from "./contextEntries";
import { mergedBlock, namesDefinition } from "../types/mergedBlock";

export const isStructMap = (value: unknown): value is Record<string, any> =>
  value != null && typeof value === "object" && !Array.isArray(value);

const isNestedBlock = (value: unknown): value is Record<string, unknown> =>
  isStructMap(value) && !(value instanceof ResolvedContextValue) && !namesDefinition(value);

export function writtenKeys(struct: Record<string, unknown>): Record<string, unknown> {
  const keys: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(struct)) {
    if (!key.startsWith("$")) setStructField(keys, key, isNestedBlock(value) ? writtenKeys(value) : true);
  }
  return keys;
}

export function withoutCleared(struct: Record<string, unknown>, cleared: ClearedKeys): Record<string, unknown> {
  const kept: Record<string, unknown> = { ...struct };
  for (const [key, inner] of Object.entries(cleared)) {
    if (!Object.hasOwn(kept, key)) continue;
    const value = kept[key];
    if (inner === true) delete kept[key];
    else if (isStructMap(value) && value["$name"] === undefined) setStructField(kept, key, withoutCleared(value, inner));
  }
  return kept;
}

export const styleSpelling = (key: string): string | null => {
  const match = /^(--|__)?([A-Za-z][A-Za-z0-9_-]*)$/.exec(key);
  return match ? `${match[1] ? "__" : ""}${match[2]!.replaceAll("-", "_")}` : null;
};

const spellingIndex = (struct: Record<string, any>): Map<string, string[]> => {
  const index = new Map<string, string[]>();
  for (const key of Object.keys(struct)) {
    const spelling = styleSpelling(key);
    if (spelling === null) continue;
    const keys = index.get(spelling);
    if (keys) keys.push(key);
    else index.set(spelling, [key]);
  }
  return index;
};

const respelled = (
  struct: Record<string, any>,
  key: string,
  displaced: ReadonlySet<string>,
): Record<string, any> => {
  const result: Record<string, any> = {};
  let placed = false;
  for (const [k, v] of Object.entries(struct)) {
    if (displaced.has(k)) {
      if (!placed) {
        setStructField(result, key, v);
        placed = true;
      }
      continue;
    }
    setStructField(result, k, v);
  }
  return result;
};

const plainPropertyNames = (struct: Record<string, any>): Set<string> =>
  new Set(
    Object.entries(struct)
      .filter(([k, v]) => !k.startsWith("$") && !isNestedBlock(v))
      .map(([k]) => getSparklePropertyName(k)),
  );

const isOverridden = (property: string, overridden: ReadonlySet<string>): boolean => {
  const name = getSparklePropertyName(property);
  return [...overridden].some((o) => name === o || name.startsWith(`${o}-`));
};

export function withoutOverriddenVariants(base: Record<string, any>, override: Record<string, any>): Record<string, any> {
  const overridden = plainPropertyNames(override);
  const kept: Record<string, any> = {};
  for (const [key, value] of Object.entries(base)) {
    if (!key.startsWith("@theme(") || !isStructMap(value)) {
      setStructField(kept, key, value);
      continue;
    }
    const variant = Object.fromEntries(Object.entries(value).filter(([property]) => !isOverridden(property, overridden)));
    if (Object.keys(variant).length > 0) setStructField(kept, key, variant);
  }
  return kept;
}

const yieldSchemeVariants = (
  base: Record<string, any>,
  override: Record<string, any>,
  result: Record<string, any>,
): void => {
  const overridden = plainPropertyNames(override);
  for (const [k, bv] of Object.entries(base)) {
    const variant = result[k];
    if (
      overridden.size === 0 ||
      !k.startsWith("@theme(") ||
      bv == null ||
      typeof bv !== "object" ||
      variant == null ||
      typeof variant !== "object"
    ) {
      continue;
    }
    const own = override[k];
    for (const p of Object.keys(bv)) {
      if (
        isOverridden(p, overridden) &&
        !(own != null && typeof own === "object" && Object.hasOwn(own, p))
      ) {
        delete variant[p];
      }
    }
    if (Object.keys(variant).length === 0) {
      delete result[k];
    }
  }
  for (const k of Object.keys(result)) {
    if (k.startsWith("@theme(")) {
      const variant = result[k];
      delete result[k];
      result[k] = variant;
    }
  }
};

function withRewrittenRulesLast(fields: Record<string, any>, base: Record<string, any>, override: Record<string, any>): Record<string, any> {
  const entries = Object.entries(fields);
  const isRule = ([, field]: [string, unknown]) => isNestedBlock(field);
  const first = entries.findIndex((entry) => isRule(entry) && Object.hasOwn(base, entry[0]) && Object.hasOwn(override, entry[0]));
  const after = first < 0 ? [] : entries.slice(first);
  if (after.every(isRule)) return fields;
  const ordered: Record<string, any> = {};
  for (const [key, field] of [...entries.slice(0, first), ...after.filter((entry) => !isRule(entry)), ...after.filter(isRule)]) setStructField(ordered, key, field);
  return ordered;
}

const join = (base: any, override: any, styled: boolean, ofStyle: boolean, order: "written" | "drawn"): any => {
  if (!isStructMap(base) || !isStructMap(override)) {
    return override;
  }
  let result: Record<string, any> = {};
  for (const [k, bv] of Object.entries(base)) {
    if (k.startsWith("$")) {
      continue;
    }
    setStructField(
      result,
      k,
      typeof bv === "object" && bv !== null ? structuredClone(bv) : bv,
    );
  }
  let spellings: Map<string, string[]> | null = null;
  for (const [k, v] of Object.entries(override)) {
    let inherited = Object.hasOwn(base, k) ? k : null;
    const spelling = styled ? styleSpelling(k) : null;
    if (spelling !== null) {
      spellings ??= spellingIndex(result);
      const displaced = (spellings.get(spelling) ?? []).filter((other) => other !== k);
      if (displaced.length > 0) {
        if (inherited === null) {
          inherited = displaced.find((other) => Object.hasOwn(base, other)) ?? null;
        }
        result = respelled(result, k, new Set(displaced));
      }
      spellings.set(spelling, [k]);
    }
    const bv = inherited !== null ? base[inherited] : undefined;
    if (isStructMap(bv) && isStructMap(v)) {
      setStructField(result, k, mergedBlock(bv, v, () => join(bv, v, styled, ofStyle, order), ofStyle));
    } else {
      setStructField(result, k, v);
    }
  }
  if (order === "drawn") result = withRewrittenRulesLast(result, base, override);
  yieldSchemeVariants(base, override, result);
  return result;
};

export const joinInPlace = (base: any, override: any, styled = false): any => join(base, override, styled, styled, "written");

export const inheritDefaults = (base: any, override: any, styled = false, ofStyle = styled): any => join(base, override, styled, ofStyle, ofStyle ? "drawn" : "written");
