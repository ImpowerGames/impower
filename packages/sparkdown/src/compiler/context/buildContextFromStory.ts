import { ensureTable } from "../syntax/contextEntries";
import { own } from "../../morph/own";
import type { Define, Value, ValueMap } from "../../vm";
import { MORPH_OWN_FIELDS } from "../morph/morphSchema";
import type { SparkProgram } from "../types/programTypes";
import { applyBuiltinDefaults, inheritDefaults } from "../builtins/builtinStructs";
import { normalizeKeyframes } from "../syntax/contextEntries";
import { mergedBlock } from "../types/mergedBlock";

const OWN_FIELDS: Partial<Record<string, ReadonlySet<string>>> = { morph: MORPH_OWN_FIELDS };

const META_PROP_KEYS = new Set<string>([
  "__storeProps",
  "__readProps",
  "__writeProps",
  "__define",
  "__defineParent",
  "__index",
]);

function setField(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function isPlainMap(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function deepMerge(base: Record<string, unknown>, override: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(override)) {
    const bv = Object.hasOwn(base, k) ? base[k] : undefined;
    if (isPlainMap(bv) && isPlainMap(v)) {
      delete result[k];
      setField(result, k, mergedBlock(bv, v, () => deepMerge(bv, v)));
    } else {
      setField(result, k, v);
    }
  }
  return result;
}

function convertValue(value: Value): unknown {
  if (Array.isArray(value)) {
    return value.map(convertValue);
  }
  if (isPlainMap(value)) {
    return convertTable(value as ValueMap);
  }
  return value;
}

function convertTable(map: ValueMap): unknown {
  const keys = Object.keys(map).filter((k) => !META_PROP_KEYS.has(k));
  if (keys.length > 0 && keys.every((k, i) => k === String(i + 1) && map[k] !== null)) {
    return keys.map((k) => convertValue(map[k]!));
  }
  const obj: Record<string, unknown> = {};
  for (const k of keys) {
    setField(obj, k, convertValue(map[k]!));
  }
  return obj;
}

export function levelProps(level: ValueMap): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, value] of Object.entries(level)) {
    if (META_PROP_KEYS.has(k) || k.startsWith("$")) continue;
    setField(out, k, convertValue(value));
  }
  return out;
}

const OWN_LEVEL_TYPES: ReadonlySet<string> = new Set(["style"]);

export function convertDefine(
  define: Define,
  ownFields?: ReadonlySet<string>,
  ownLevel = false,
): Record<string, unknown> {
  let merged: Record<string, unknown> = {};
  for (let i = ownLevel ? 0 : define.levels.length - 1; i >= 0; i -= 1) {
    const props = levelProps(define.levels[i]!);
    if (i > 0) {
      for (const field of ownFields ?? []) delete props[field];
    }
    merged = deepMerge(merged, props);
  }
  merged["$type"] = define.type ?? "";
  merged["$name"] = define.name;
  return merged;
}

export function readRuntimeDefine(
  defines: readonly Define[],
  name: string,
  type: string,
  defaults: unknown,
): Record<string, unknown> | undefined {
  const named = defines.filter((d) => d.name === name && d.type === type);
  const define = named.find((d) => d.within.includes(type)) ?? named.at(-1);
  return define ? inheritDefaults(convertDefine(define), defaults) : undefined;
}

export function readProgramDefine(
  defines: readonly Define[],
  program: SparkProgram,
  binding: string,
  defaults: unknown,
): Record<string, unknown> | undefined {
  const found = program.defineBindings?.get(binding);
  return found ? readRuntimeDefine(defines, found.name, found.kind, defaults) : undefined;
}

function listAnimationKeyframes(
  context: Record<string, Record<string, unknown>>,
): void {
  for (const kind of ["animation", "texteffect"]) {
    for (const struct of Object.values(context[kind] ?? {})) {
      if (!struct || typeof struct !== "object") continue;
      const animation = struct as Record<string, unknown>;
      const keyframes = animation["keyframes"];
      if (Array.isArray(keyframes)) continue;
      const normalized = normalizeKeyframes(keyframes, kind === "texteffect");
      animation["keyframes"] = Array.isArray(normalized) ? normalized : [];
    }
  }
}

export function overlayStructs(
  compiled: Record<string, unknown> | undefined,
  declared: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...compiled };
  for (const [name, struct] of Object.entries(declared)) {
    const base = compiled && Object.hasOwn(compiled, name) ? compiled[name] : undefined;
    setField(merged, name, isPlainMap(base) && isPlainMap(struct) ? deepMerge(base, struct) : struct);
  }
  return merged;
}

export function buildDefinesContext(
  defines: readonly Define[],
  onlyType?: string,
): Record<string, Record<string, unknown>> {
  const context: Record<string, Record<string, unknown>> = {};
  for (const define of defines) {
    if (!define.type && (!onlyType || define.name === onlyType)) {
      const defaults = convertDefine(define);
      if (Object.keys(defaults).some((k) => !k.startsWith("$"))) {
        defaults["$type"] = define.name;
        defaults["$name"] = "$default";
        ensureTable(context, define.name)["$default"] ??= defaults;
      }
    }
    if (!define.type) continue;
    for (const lister of define.within) {
      if (onlyType && lister !== onlyType) continue;
      const structs = ensureTable(context, lister);
      if (Object.hasOwn(structs, define.name)) continue;
      setField(structs, define.name, convertDefine(define, own(OWN_FIELDS, lister), OWN_LEVEL_TYPES.has(lister)));
    }
  }
  const withoutKindLevels = Object.entries(context).filter(([type]) => OWN_LEVEL_TYPES.has(type) || own(OWN_FIELDS, type));
  applyBuiltinDefaults(Object.fromEntries(withoutKindLevels));
  listAnimationKeyframes(context);
  return context;
}
