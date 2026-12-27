import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import type { DefinitionValues, OwnValues } from "../../types/definitionTypes";
import type { ProjectReadView } from "../contracts";
import { BUILTIN_ENTRY, DEFINITION_VALUES } from "../inputTables";
import { namesInChain, type PropertyOwner } from "./definitionProperties";

const holds = (values: OwnValues, [key, ...rest]: readonly string[]): boolean => {
  if (key === undefined || typeof values === "boolean") return values !== false;
  return Object.hasOwn(values, key) && holds(values[key]!, rest);
};

const isEmptied = (values: OwnValues): boolean => {
  if (typeof values === "boolean") return !values;
  const inner = Object.values(values);
  return inner.length > 0 && inner.every(isEmptied);
};

const hasValue = (read: ProjectReadView, type: string, name: string, path: readonly string[], part: keyof DefinitionValues): boolean => {
  const values = read.get(DEFINITION_VALUES, [type, name])?.[part] ?? false;
  const [property] = path;
  if (typeof values !== "boolean" && property !== undefined && Object.hasOwn(values, property) && isEmptied(values[property]!)) return false;
  return holds(values, path);
};

export const hasOwnValue = (read: ProjectReadView, type: string, name: string, path: readonly string[]): boolean =>
  read.get(BUILTIN_ENTRY, [type, name]) || hasValue(read, type, name, path, "given");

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
