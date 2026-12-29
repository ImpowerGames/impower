import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import type { OwnValues } from "../../types/definitionTypes";
import type { ProjectReadView } from "../contracts";
import { BUILTIN_ENTRY, DEFINITION_VALUES } from "../inputTables";
import { namesInChain, type PropertyOwner } from "./definitionProperties";

const holds = (values: OwnValues, [key, ...rest]: readonly string[]): boolean => {
  if (key === undefined || typeof values === "boolean") return values !== false;
  return Object.hasOwn(values, key) && holds(values[key]!, rest);
};

export const hasOwnValue = (read: ProjectReadView, type: string, name: string, path: readonly string[]): boolean =>
  read.get(BUILTIN_ENTRY, [type, name]) || holds(read.get(DEFINITION_VALUES, [type, name])?.given ?? false, path);

const valueAt = (values: OwnValues, path: readonly string[]): OwnValues =>
  path.reduce((held, key) => (typeof held === "boolean" ? held : Object.hasOwn(held, key) && held[key]!), values);

const keptAt = (read: ProjectReadView, type: string, name: string, path: readonly string[]): OwnValues =>
  valueAt(read.get(DEFINITION_VALUES, [type, name])?.kept ?? false, path);

const isWhole = (values: OwnValues): boolean => {
  if (typeof values === "boolean") return values;
  const keys = Object.keys(values);
  return keys.length > 0 && keys.every((_, i) => Object.hasOwn(values, String(i + 1)));
};

export function fallsOnWhole(read: ProjectReadView, type: string, name: string, path: readonly string[]): boolean {
  const around = path.slice(0, -1);
  const links = [KIND_DEFAULTS, ...namesInChain(read, type, name)].reverse();
  const held = links.map((link) => keptAt(read, type, link, around)).find((value) => value !== false) ?? false;
  return around.length > 0 ? isWhole(held) : held === true;
}

export function inheritedFrom(
  read: ProjectReadView,
  type: string,
  name: string,
  path: readonly string[],
  declaredIn: string | undefined,
): PropertyOwner | undefined {
  const parents = namesInChain(read, type, name).slice(0, -1).reverse();
  const holder = [...parents, KIND_DEFAULTS].find((link) => keptAt(read, type, link, path) !== false);
  if (holder !== undefined && path.length > 1 && isWhole(keptAt(read, type, holder, path.slice(0, -1)))) return undefined;
  if (holder !== undefined && holder !== KIND_DEFAULTS) return { type, name: holder };
  if (declaredIn === KIND_DEFAULTS || holder !== undefined) return { type };
  return declaredIn !== undefined && parents.includes(declaredIn) ? { type, name: declaredIn } : undefined;
}
