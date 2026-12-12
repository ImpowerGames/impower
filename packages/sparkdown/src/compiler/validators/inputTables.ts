import type { InputTable, ProjectInputs } from "./contracts";

const sameJson = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

export const sameStrings = (a: readonly string[], b: readonly string[]): boolean =>
  a === b || (a.length === b.length && a.every((value, i) => value === b[i]));

const own = (record: object | undefined, key: string): unknown =>
  record && Object.hasOwn(record, key) ? (record as Record<string, unknown>)[key] : undefined;

const locations = (field: "functionLocations" | "sceneLocations" | "knotLocations"): InputTable<string, unknown> => ({
  name: field,
  input: (key, inputs) => own(inputs[field], key),
  equal: sameJson,
});

export const FUNCTION_LOCATIONS = locations("functionLocations");
export const SCENE_LOCATIONS = locations("sceneLocations");
export const KNOT_LOCATIONS = locations("knotLocations");

export type SparkleKind = "layouts" | "screens" | "components";

export const SPARKLE_NAMES: InputTable<SparkleKind, readonly string[]> = {
  name: "sparkleNames",
  input: (kind, inputs) => Object.keys((own(inputs.sparkle, kind) as object | undefined) ?? {}).sort(),
  equal: sameStrings,
};

export const SPARKLE_TREE: InputTable<readonly [SparkleKind, string], unknown> = {
  name: "sparkleTree",
  input: ([kind, name], inputs) => own(own(inputs.sparkle, kind) as object | undefined, name),
  equal: sameJson,
};

export type DefinitionsPart = "builtins" | "optionals" | "schemas";

export const CONFIGURED_DEFINITIONS: InputTable<DefinitionsPart, any> = {
  name: "configuredDefinitions",
  input: (part, inputs) => own(inputs.definitions, part),
};

export const DECLARED_PARENT_TYPE: InputTable<string, boolean> = {
  name: "declaredParentType",
  input: (type, inputs) => inputs.declaredParentTypes?.has(type) ?? false,
};

export const DEFINITION_ORDER: InputTable<string, readonly string[]> = {
  name: "definitionOrder",
  input: (type, inputs) => Object.keys((own(inputs.context, type) as object | undefined) ?? {}),
  equal: sameStrings,
};

export const CONTEXT_TYPE: InputTable<string, boolean> = {
  name: "contextType",
  input: (type, inputs) => own(inputs.context, type) !== undefined,
};

export const INPUT_TABLES: readonly InputTable<any, any>[] = [
  CONTEXT_TYPE,
  DEFINITION_ORDER,
  FUNCTION_LOCATIONS,
  SCENE_LOCATIONS,
  KNOT_LOCATIONS,
  SPARKLE_NAMES,
  SPARKLE_TREE,
  CONFIGURED_DEFINITIONS,
  DECLARED_PARENT_TYPE,
];

export type { ProjectInputs };
