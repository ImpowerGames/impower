import type { SparkDeclaration } from "../types/programTypes";
import type { ProjectReadView } from "./contracts";
import { CONFIGURED_DEFINITIONS, DEFINED_ENTRY } from "./inputTables";
import { readProperty } from "../syntax/propertyPath";

export interface DeclaredProperty {
  type: string;
  name: string;
  property: string;
}

export const declaredPropertyOf = (
  declaration: SparkDeclaration | undefined,
): DeclaredProperty | undefined =>
  declaration?.type && declaration.property
    ? { type: declaration.type, name: declaration.name, property: declaration.property }
    : undefined;

export const expectedPropertyPath = (
  read: ProjectReadView,
  { type, property }: DeclaredProperty,
  recursiveWhen: (recursive: unknown) => boolean,
): string => {
  const recursive = (read.entry(type, "$default") as any)?.["$recursive"];
  const propertyPath = recursiveWhen(recursive) ? property.split(".").at(-1) || "" : property;
  const trimmedPropertyPath = propertyPath.startsWith(".") ? propertyPath.slice(1) : propertyPath;
  return trimmedPropertyPath
    .split(".")
    .map((x) => (!Number.isNaN(Number(x)) ? 0 : x))
    .join(".");
};

export const schemaOptionsAt = (read: ProjectReadView, declared: DeclaredProperty, path: string): unknown[] => [
  readProperty(path, read.entry(declared.type, `$schema:${declared.name}`)),
  readProperty(path, read.entry(declared.type, "$schema")),
  readProperty(path, read.get(CONFIGURED_DEFINITIONS, "schemas")?.[declared.type]?.["$schema"]),
];

export const optionalValueAt = (read: ProjectReadView, declared: DeclaredProperty, path: string): unknown =>
  readProperty(
    path,
    undefined,
    ...(declared.type === "style" ? [] : [read.get(DEFINED_ENTRY, [declared.type, "$default"]), read.entry(declared.type, "$default")]),
    read.entry(declared.type, `$optional:${declared.name}`),
    read.entry(declared.type, "$optional"),
    read.get(CONFIGURED_DEFINITIONS, "optionals")?.[declared.type]?.["$optional"],
  );

const truthy = (value: unknown) => Boolean(value);

export const getExpectedSelectorTypes = (
  read: ProjectReadView,
  declaration: SparkDeclaration | undefined,
): string[] => {
  const declared = declaredPropertyOf(declaration);
  if (!declared) {
    return [];
  }
  const expectedSelectorTypes = new Set<string>();
  const path = expectedPropertyPath(read, declared, truthy);
  const expectedPropertyValue = optionalValueAt(read, declared, path);
  if (
    expectedPropertyValue &&
    typeof expectedPropertyValue === "object" &&
    "$type" in expectedPropertyValue &&
    typeof expectedPropertyValue.$type === "string"
  ) {
    expectedSelectorTypes.add(expectedPropertyValue.$type);
  }
  for (const schemaPropertyValueArray of schemaOptionsAt(read, declared, path)) {
    if (Array.isArray(schemaPropertyValueArray)) {
      for (const optionValue of schemaPropertyValueArray) {
        if (
          optionValue &&
          typeof optionValue === "object" &&
          "$type" in optionValue &&
          typeof optionValue.$type === "string"
        ) {
          expectedSelectorTypes.add(optionValue.$type);
        }
      }
    }
  }
  return Array.from(expectedSelectorTypes);
};
