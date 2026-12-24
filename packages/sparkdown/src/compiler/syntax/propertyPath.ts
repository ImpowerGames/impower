import { traverse } from "./cstTraversal";
import type { SparkDeclaration } from "../types/programTypes";

export const getProperty = <T>(
  obj: any,
  propertyPath: string,
): T | undefined => {
  if (!propertyPath) {
    return obj;
  }
  if (obj == null) {
    return undefined;
  }
  let cur = obj;
  const parts = propertyPath.split(".");
  for (const part of parts) {
    if (typeof cur === "object" && part) {
      cur = cur && Object.hasOwn(cur, part) ? cur[part] : undefined;
    }
  }
  return cur;
};

export const setProperty = (
  obj: any,
  propertyPath: string,
  value: unknown,
  skip?: (curr: any, key: string) => boolean,
): { successfullySet: string; error: boolean } => {
  const successfullySetParts: string[] = [];
  let error = false;
  let curr = obj;
  const keys = propertyPath.split(".");
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    if (typeof curr === "object" && key !== "") {
      if (i === keys.length - 1) {
        if (Array.isArray(curr) && Number.isNaN(Number(key))) {
          error = true;
          break;
        }
        if (skip?.(curr, key)) {
          break;
        }
        curr[key] = value;
      } else {
        if (curr[key] == null || typeof curr[key] !== "object") {
          if (Array.isArray(curr) && Number.isNaN(Number(key))) {
            error = true;
            break;
          }
          if (skip?.(curr, key)) {
            break;
          }
          const nextKey = keys[i + 1];
          const isArray = !Number.isNaN(Number(nextKey));
          curr[key] = isArray ? [] : {};
        }
        curr = curr[key];
      }
    }
    successfullySetParts.push(key);
  }
  return { successfullySet: successfullySetParts.join("."), error };
};

const search = (
  obj: any,
  nameSelector: string,
  fuzzy: boolean | undefined,
  fieldPath: string = "",
): [any, string] => {
  for (const [k, v] of Object.entries(obj)) {
    const path = fieldPath ? `${fieldPath}.${k}` : k;
    if (k === nameSelector) {
      return [v, path];
    }
    if (fuzzy && k.split(" ").includes(nameSelector)) {
      return [v, path];
    }
    if (v && typeof v === "object") {
      const [matchValue, matchPath] = search(v, nameSelector, fuzzy, path);
      if (matchValue !== undefined) {
        return [matchValue, matchPath];
      }
    }
  }
  return [undefined, fieldPath];
};

export const selectProperty = <T>(
  obj: any,
  propertyPath: string,
  fuzzy?: boolean,
): [T | undefined, string] => {
  if (!propertyPath) {
    return obj;
  }
  let found: string[] = [];
  let cur = obj;
  const parts = propertyPath.split(".");
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (cur == null) {
      return [undefined, found.join(".")];
    }
    if (typeof cur !== "object") {
      return [undefined, found.join(".")];
    }
    if (part) {
      const next = Object.hasOwn(cur, part) ? cur[part] : undefined;
      if (next === undefined) {
        return [undefined, found.join(".")];
      }
      cur = next;
      found.push(part);
    } else {
      let target = "";
      while (!target && i < parts.length - 1) {
        i += 1;
        target = parts[i] || "";
      }
      if (!target) {
        return [undefined, found.join(".")];
      }
      const [matchValue, matchPath] = search(cur, target, fuzzy);
      if (matchValue === undefined) {
        return [undefined, found.join(".")];
      }
      cur = matchValue;
      found.push(...matchPath.split("."));
    }
  }
  return [cur, found.join(".")];
};

export function readProperty(
  propertyPath: string,
  obj: any,
  ...fallbacks: any[]
) {
  const propertyValue = getProperty(obj, propertyPath);
  if (propertyValue !== undefined) {
    return propertyValue;
  }
  for (const fallback of fallbacks) {
    const propertyValue = getProperty(fallback, propertyPath);
    if (propertyValue !== undefined) {
      return propertyValue;
    }
  }
  return undefined;
}

export const getAllProperties = <T>(
  obj: T,
  isLeaf?: (fieldPath: string, fieldValue: unknown) => boolean,
): Record<string, unknown> => {
  const props: Record<string, unknown> = {};
  traverse(
    obj,
    (path, v) => {
      props[path] = v;
    },
    isLeaf,
  );
  return props;
};

export const getAccessPath = (declaration: SparkDeclaration) => {
  const nameParts: string[] = [];
  if (declaration.modifier) {
    nameParts.push("$" + declaration.modifier);
  }
  if (declaration.name) {
    nameParts.push(declaration.name);
  }
  const qualifiedName = nameParts.join(":") || "$default";
  const pathParts: string[] = [declaration.type, qualifiedName];
  if (declaration.property) {
    const trimmedPropertyPath = declaration.property.startsWith(".")
      ? declaration.property.slice(1)
      : declaration.property;
    pathParts.push(trimmedPropertyPath);
  }
  return pathParts.join(".");
};
