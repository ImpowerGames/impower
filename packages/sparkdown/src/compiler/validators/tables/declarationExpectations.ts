import {
  type DeclaredProperty,
  expectedPropertyPath,
  getExpectedSelectorTypes,
  optionalValueAt,
  schemaOptionsAt,
} from "../getExpectedSelectorTypes";
import { readProperty } from "../../syntax/propertyPath";
import { storyTextOf } from "../../../display/storyParts";
import type { DerivedTable } from "../contracts";
import { DEFINED_ENTRY, sameStrings, TARGET_AMENDMENTS } from "../inputTables";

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

export interface AssignedValueType {
  typeOf: string;
  holdsNumber: boolean;
  storyText: boolean;
}

const holdsNumber = (value: string) => value.trim() !== "" && Number.isFinite(Number(value));

const valueTypeIn = (entry: unknown, property: string): AssignedValueType | undefined => {
  const value: any = readProperty(property, entry);
  if (value === undefined) return undefined;
  if (typeof value === "object" && value !== null && "$name" in value && !value.$type) return undefined;
  return {
    typeOf: typeof value,
    holdsNumber: typeof value === "string" && holdsNumber(value),
    storyText: storyTextOf(value) !== undefined,
  };
};

const sameValueType = (a: AssignedValueType | undefined, b: AssignedValueType | undefined): boolean =>
  a?.typeOf === b?.typeOf && a?.holdsNumber === b?.holdsNumber && a?.storyText === b?.storyText;

export const ASSIGNED_VALUE_TYPE: DerivedTable<DeclarationKey, AssignedValueType | undefined> = {
  name: "assignedValueType",
  compute: ([type, name, property], read) =>
    type && property ? valueTypeIn(read.entry(type, name || "$default"), property) : undefined,
  equal: sameValueType,
};

export const DEFINED_VALUE_TYPE: DerivedTable<DeclarationKey, AssignedValueType | undefined> = {
  name: "definedValueType",
  compute: (declaration, read) => {
    const [type, name, property] = declaration;
    const defined = type && property ? read.get(DEFINED_ENTRY, [type, name || "$default"]) : undefined;
    return defined === undefined ? read.get(ASSIGNED_VALUE_TYPE, declaration) : valueTypeIn(defined, property);
  },
  equal: sameValueType,
};

export const AMENDED_VALUE_TYPE: DerivedTable<readonly [...DeclarationKey, written: string], AssignedValueType | undefined> = {
  name: "amendedValueType",
  compute: ([type, name, property, written], read) => {
    const amendment = read
      .get(TARGET_AMENDMENTS, [type, name])
      .find((block) => Object.hasOwn(block.written, property) && block.written[property] === written);
    return amendment && valueTypeIn(amendment.struct, property);
  },
  equal: sameValueType,
};

export const satisfiesExpectedType = (assigned: AssignedValueType, expected: ExpectedPropertyValue) =>
  assigned.typeOf === expected.typeOf ||
  (expected.named && assigned.typeOf === "string") ||
  (expected.typeOf === "number" && assigned.holdsNumber) ||
  (expected.typeOf === "string" && assigned.storyText);

const definedRecursive = (recursive: unknown) => recursive != null;

export interface ExpectedPropertyValue {
  typeOf: string;
  label: string;
  named: boolean;
}

export const EXPECTED_PROPERTY_VALUE: DerivedTable<DeclarationKey, ExpectedPropertyValue | undefined> = {
  name: "expectedPropertyValue",
  compute: (key, read) => {
    const declared = declaredOf(key);
    if (!declared) return undefined;
    const value: any = optionalValueAt(read, declared, expectedPropertyPath(read, declared, definedRecursive));
    if (value == null) return undefined;
    const named = typeof value === "object" && "$type" in value;
    if (typeof value === "object" && !named) return undefined;
    return {
      typeOf: typeof value,
      label: named ? `${value.$type}` : typeof value,
      named,
    };
  },
  equal: (a, b) => a?.typeOf === b?.typeOf && a?.label === b?.label && a?.named === b?.named,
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
