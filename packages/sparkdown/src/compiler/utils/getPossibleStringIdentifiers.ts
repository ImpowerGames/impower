import type { SparkDeclaration } from "../types/SparkDeclaration";
import type { ProjectReadView } from "../validators/contracts";
import { declaredPropertyOf, expectedPropertyPath, schemaOptionsAt } from "./getExpectedSelectorTypes";

export const getPossibleStringIdentifiers = (
  read: ProjectReadView,
  declaration: SparkDeclaration | undefined,
): string[] => {
  const declared = declaredPropertyOf(declaration);
  if (!declared) {
    return [];
  }
  const possibleStringIdentifiers = new Set<string>();
  const path = expectedPropertyPath(read, declared, Boolean);
  for (const schemaPropertyValueArray of schemaOptionsAt(read, declared, path)) {
    if (Array.isArray(schemaPropertyValueArray)) {
      for (const optionValue of schemaPropertyValueArray) {
        if (optionValue && typeof optionValue === "string") {
          possibleStringIdentifiers.add(optionValue);
        }
      }
    }
  }
  return Array.from(possibleStringIdentifiers);
};
