import type { SparkSelector } from "../types/SparkSelector";
import type { ProjectReadView } from "../validators/contracts";
import { CONTEXT_TYPE, DEFINITION_ORDER } from "../validators/inputTables";
import { nameText } from "./cueCharacter";
import { selectProperty } from "./selectProperty";

const searchNames = (
  read: ProjectReadView,
  type: string,
  target: string,
  fuzzy: boolean | undefined,
): [unknown, string] => {
  for (const name of read.get(DEFINITION_ORDER, type)) {
    if (name === target || (fuzzy && name.split(" ").includes(target))) {
      return [read.entry(type, name), name];
    }
    const struct = read.entry(type, name);
    if (struct && typeof struct === "object") {
      const [value, path] = selectProperty<unknown>({ [name]: struct }, `.${target}`, fuzzy);
      if (value !== undefined) {
        return [value, path];
      }
    }
  }
  return [undefined, ""];
};

const selectContextPath = <T>(
  read: ProjectReadView,
  path: string,
  fuzzy?: boolean,
): [T | undefined, string] => {
  const parts = path.split(".");
  const type = parts[0]!;
  if (parts.length === 1) {
    return read.get(CONTEXT_TYPE, type) ? [read.names(type) as T, type] : [undefined, ""];
  }
  if (parts[1]) {
    const name = parts[1];
    const struct = read.entry(type, name);
    if (struct === undefined) {
      return [undefined, type];
    }
    if (parts.length === 2) {
      return [struct as T, `${type}.${name}`];
    }
    const rest = parts.slice(2).join(".");
    if (!rest) {
      return [undefined, `${type}.${name}`];
    }
    const [value, found] = selectProperty<T>(struct, rest, fuzzy);
    return [value, found ? `${type}.${name}.${found}` : `${type}.${name}`];
  }
  let i = 1;
  let target = "";
  while (!target && i < parts.length - 1) {
    i += 1;
    target = parts[i] || "";
  }
  if (!target) {
    return [undefined, type];
  }
  const [match, matchPath] = searchNames(read, type, target, fuzzy);
  if (match === undefined) {
    return [undefined, type];
  }
  if (i + 1 >= parts.length) {
    return [match as T, `${type}.${matchPath}`];
  }
  const rest = parts.slice(i + 1).join(".");
  if (!rest) {
    return [undefined, `${type}.${matchPath}`];
  }
  const [value, found] = selectProperty<T>(match, rest, fuzzy);
  return [value, found ? `${type}.${matchPath}.${found}` : `${type}.${matchPath}`];
};

export const resolveSelector = <T>(
  read: ProjectReadView,
  selector: SparkSelector,
  expectedSelectorTypes: readonly string[],
): [T | undefined, string | undefined] => {
  const searchSelectorTypes =
    selector.types && selector.types.length > 0
      ? selector.types
      : expectedSelectorTypes;
  for (const selectorType of searchSelectorTypes) {
    if (selector.name) {
      const selectorName = selector.name;
      const selectorPath = `${selectorType}.${selectorName}`;
      const exact = read.entry(selectorType, selectorName);
      if (exact !== undefined) {
        return [exact as T, selectorPath];
      }
      const [obj, foundPath] = selectContextPath<T>(read, selectorPath, selector.fuzzy);
      if (obj !== undefined) {
        return [obj, foundPath];
      }
    } else if (selector.property && selector.value) {
      for (const name of read.get(DEFINITION_ORDER, selectorType)) {
        const [propValue] = selectContextPath(
          read,
          `${selectorType}.${name}.${selector.property}`,
          selector.fuzzy,
        );
        if (propValue !== undefined && (propValue === selector.value || nameText(propValue) === selector.value)) {
          return [read.entry(selectorType, name) as T, `${selectorType}.${name}`];
        }
      }
    } else {
      const [obj, foundPath] = selectContextPath<T>(read, selectorType, selector.fuzzy);
      if (obj !== undefined) {
        return [obj, foundPath];
      }
    }
  }
  return [undefined, undefined];
};
