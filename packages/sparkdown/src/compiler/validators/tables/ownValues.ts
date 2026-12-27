import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import type { DefinitionValues, OwnValues } from "../../types/definitionTypes";
import type { ProjectReadView } from "../contracts";
import { BUILTIN_ENTRY, DEFINITION_VALUES } from "../inputTables";
import { namesInChain, type PropertyOwner } from "./definitionProperties";

const holds = (values: OwnValues, [key, ...rest]: readonly string[]): boolean => {
  if (key === undefined || typeof values === "boolean") return values !== false;
  return Object.hasOwn(values, key) && holds(values[key]!, rest);
};

const hasValue = (read: ProjectReadView, type: string, name: string, path: readonly string[], part: keyof DefinitionValues): boolean =>
  holds(read.get(DEFINITION_VALUES, [type, name])?.[part] ?? false, path);

export const hasOwnValue = (read: ProjectReadView, type: string, name: string, path: readonly string[]): boolean =>
  read.get(BUILTIN_ENTRY, [type, name]) || hasValue(read, type, name, path, "given");

const valueAt = (values: OwnValues, path: readonly string[]): OwnValues =>
  path.reduce((held, key) => (typeof held === "boolean" ? held : Object.hasOwn(held, key) && held[key]!), values);

const holdsList = (values: { [key: string]: OwnValues }): boolean => {
  const keys = Object.keys(values);
  return keys.length > 0 && keys.every((_, i) => Object.hasOwn(values, String(i + 1)));
};

export function fallsOnWhole(read: ProjectReadView, type: string, name: string, path: readonly string[]): boolean {
  const held = [KIND_DEFAULTS, ...namesInChain(read, type, name)]
    .reverse()
    .map((link) => valueAt(read.get(DEFINITION_VALUES, [type, link])?.kept ?? false, path.slice(0, -1)))
    .find((value) => value !== false);
  return typeof held === "object" ? holdsList(held) : held === true;
}

export function inheritedFrom(
  read: ProjectReadView,
  type: string,
  name: string,
  path: readonly string[],
  declaredIn: string | undefined,
): PropertyOwner | undefined {
  const parents = namesInChain(read, type, name).slice(0, -1).reverse();
  const parent = parents.find((link) => hasValue(read, type, link, path, "kept"));
  if (parent !== undefined) return { type, name: parent };
  if (declaredIn === KIND_DEFAULTS || hasValue(read, type, KIND_DEFAULTS, path, "kept")) return { type };
  return declaredIn !== undefined && parents.includes(declaredIn) ? { type, name: declaredIn } : undefined;
}
