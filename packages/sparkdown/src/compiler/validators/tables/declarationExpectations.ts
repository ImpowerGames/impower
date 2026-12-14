import {
  type DeclaredProperty,
  expectedPropertyPath,
  getExpectedSelectorTypes,
  optionalValueAt,
  schemaOptionsAt,
} from "../../utils/getExpectedSelectorTypes";
import { getPossibleStringIdentifiers } from "../../utils/getPossibleStringIdentifiers";
import type { DerivedTable } from "../contracts";
import { sameStrings } from "../inputTables";

export type DeclarationKey = readonly [type: string, name: string, property: string];

const declarationOf = ([type, name, property]: DeclarationKey) => ({ modifier: "", type, name, property });

const declaredOf = ([type, name, property]: DeclarationKey): DeclaredProperty | undefined =>
  type && property ? { type, name, property } : undefined;

export const declarationKeyOf = (
  declaration: { type?: string; name?: string; property?: string } | undefined,
): DeclarationKey => [declaration?.type ?? "", declaration?.name ?? "", declaration?.property ?? ""];

export const EXPECTED_SELECTOR_TYPES: DerivedTable<DeclarationKey, readonly string[]> = {
  name: "expectedSelectorTypes",
  compute: (key, read) => getExpectedSelectorTypes(read, declarationOf(key)),
  equal: sameStrings,
};

export const POSSIBLE_STRING_IDENTIFIERS: DerivedTable<DeclarationKey, readonly string[]> = {
  name: "possibleStringIdentifiers",
  compute: (key, read) => getPossibleStringIdentifiers(read, declarationOf(key)),
  equal: sameStrings,
};

const definedRecursive = (recursive: unknown) => recursive != null;

export interface ExpectedPropertyValue {
  typeOf: string;
  label: string;
}

export const EXPECTED_PROPERTY_VALUE: DerivedTable<DeclarationKey, ExpectedPropertyValue | undefined> = {
  name: "expectedPropertyValue",
  compute: (key, read) => {
    const declared = declaredOf(key);
    if (!declared) return undefined;
    const value: any = optionalValueAt(read, declared, expectedPropertyPath(read, declared, definedRecursive));
    if (value == null) return undefined;
    return {
      typeOf: typeof value,
      label: typeof value === "object" && "$type" in value ? `${value.$type}` : typeof value,
    };
  },
  equal: (a, b) => a?.typeOf === b?.typeOf && a?.label === b?.label,
};

export const SCHEMA_SCALAR_TYPES: DerivedTable<DeclarationKey, readonly string[] | undefined> = {
  name: "schemaScalarTypes",
  compute: (key, read) => {
    const declared = declaredOf(key);
    if (!declared) return undefined;
    const path = expectedPropertyPath(read, declared, definedRecursive);
    const values = schemaOptionsAt(read, declared, path).find((value) => value !== undefined);
    if (!Array.isArray(values)) return undefined;
    return [...new Set(values.filter((v) => typeof v !== "object").map((v) => typeof v))].sort();
  },
  equal: (a, b) => (a === undefined || b === undefined ? a === b : sameStrings(a, b)),
};
