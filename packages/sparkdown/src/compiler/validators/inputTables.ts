import type { DefinitionLayers, DefinitionValues, WrittenValue } from "../types/definitionTypes";
import { isPreludeTree } from "../syntax/preludeTrees";
import type { AssetCollision } from "../types/diagnosticTypes";
import type { InputTable, ProjectInputs } from "./contracts";

export const sameJson = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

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

export type SparkleKind = "layouts" | "components";

export const SPARKLE_KINDS: readonly SparkleKind[] = ["layouts", "components"];

export const SPARKLE_NAMES: InputTable<SparkleKind, readonly string[]> = {
  name: "sparkleNames",
  input: (kind, inputs) => Object.freeze(Object.keys((own(inputs.sparkle, kind) as object | undefined) ?? {}).sort()),
  equal: sameStrings,
};

export const SPARKLE_DECLARED: InputTable<readonly [SparkleKind, string], boolean> = {
  name: "sparkleDeclared",
  input: ([kind, name], inputs) => own(own(inputs.sparkle, kind) as object | undefined, name) !== undefined,
};

export const SPARKLE_ORDER: InputTable<SparkleKind, readonly string[]> = {
  name: "sparkleOrder",
  input: (kind, inputs) => Object.freeze(Object.keys((own(inputs.sparkle, kind) as object | undefined) ?? {})),
  equal: sameStrings,
};

export const SPARKLE_TREE: InputTable<readonly [SparkleKind, string], unknown> = {
  name: "sparkleTree",
  input: ([kind, name], inputs) => own(own(inputs.sparkle, kind) as object | undefined, name),
  equal: sameJson,
};

export const SPARKLE_AUTHORED: InputTable<readonly [SparkleKind, string], boolean> = {
  name: "sparkleAuthored",
  input: ([kind, name], inputs) => {
    const tree = own(own(inputs.sparkle, kind) as object | undefined, name);
    return typeof tree === "object" && tree !== null && !isPreludeTree(tree);
  },
};

export type DefinitionsPart = "builtins" | "optionals" | "schemas";

export const SPARKLE_ROOT: InputTable<readonly [SparkleKind, string], unknown> = {
  name: "sparkleRoot",
  input: ([kind, name], inputs) => own(own(inputs.sparkle, kind) as object | undefined, name),
};

export const WRITTEN_TARGET: InputTable<string, boolean> = {
  name: "writtenTarget",
  input: (target, inputs) => inputs.factKeys?.("write-targets").has(target) ?? false,
};

export const lineTargetKey = (target: string): string => `@${target}`;

export const LINE_TARGET: InputTable<string, boolean> = {
  name: "lineTarget",
  input: (target, inputs) => inputs.factKeys?.("write-targets").has(lineTargetKey(target)) ?? false,
};

export const CONFIGURED_DEFINITIONS: InputTable<DefinitionsPart, any> = {
  name: "configuredDefinitions",
  input: (part, inputs) => own(inputs.definitions, part),
};

export const DEFINITION_LAYERS: InputTable<readonly [type: string, name: string], DefinitionLayers | undefined> = {
  name: "definitionLayers",
  input: ([type, name], inputs) =>
    own(own(inputs.definitionLayers, type) as object | undefined, name) as DefinitionLayers | undefined,
  equal: sameJson,
};

export const DEFINED_ENTRY: InputTable<readonly [type: string, name: string], unknown> = {
  name: "definedEntry",
  input: ([type, name], inputs) => own(own(inputs.definedEntries, type) as object | undefined, name),
  equal: sameJson,
};

export const PROGRAM_FILE: InputTable<string, boolean> = {
  name: "programFile",
  input: (src, inputs) => own(inputs.files, src) !== undefined,
};

export const BUILTIN_ENTRY: InputTable<readonly [type: string, name: string], boolean> = {
  name: "builtinEntry",
  input: ([type, name], inputs) => own(own(inputs.builtinContext, type) as object | undefined, name) !== undefined,
};

export const BUILTIN_VALUE: InputTable<readonly [type: string, name: string], unknown> = {
  name: "builtinValue",
  input: ([type, name], inputs) =>
    own(own((inputs.builtinContext ?? own(inputs.definitions, "builtins")) as object | undefined, type) as object | undefined, name),
  equal: sameJson,
};

const NO_VALUES: readonly WrittenValue[] = Object.freeze([]);

export const WRITTEN_VALUES: InputTable<readonly [type: string, name: string], readonly WrittenValue[]> = {
  name: "writtenValues",
  input: ([type, name], inputs) => inputs.writtenValues?.get(`${type}/${name}`) ?? NO_VALUES,
  equal: sameJson,
};

export const DEFINITION_VALUES: InputTable<readonly [type: string, name: string], DefinitionValues | undefined> = {
  name: "definitionValues",
  input: ([type, name], inputs) => inputs.definitionValues?.get(`${type}/${name}`),
  equal: sameJson,
};

export const READ_FIELD: InputTable<readonly [path: readonly string[], at: number], boolean> = {
  name: "readField",
  input: ([path, at], inputs) => inputs.readsField?.(path, at) ?? false,
};

export const DECLARED_PARENT_TYPE: InputTable<string, boolean> = {
  name: "declaredParentType",
  input: (type, inputs) => inputs.declaredParentTypes?.has(type) ?? false,
};

const NO_NAMES: readonly string[] = Object.freeze([]);

export const IMPLICIT_NAMES: InputTable<readonly [type: string, length: number], readonly string[]> = {
  name: "implicitNames",
  input: ([type, length], inputs) => inputs.implicitNames?.get(type)?.get(length) ?? NO_NAMES,
  equal: sameStrings,
};

const NO_COLLISIONS: readonly AssetCollision[] = Object.freeze([]);

export const ASSET_COLLISIONS: InputTable<string, readonly AssetCollision[]> = {
  name: "assetCollisions",
  input: (name, inputs) => inputs.assetCollisions?.get(name) ?? NO_COLLISIONS,
  equal: sameJson,
};

export const COLLIDING_NAMES: InputTable<string, readonly string[]> = {
  name: "collidingNames",
  input: (_, inputs) => Object.freeze([...(inputs.assetCollisions?.keys() ?? [])]),
  equal: sameStrings,
};

export const REFERENCED_COLLISION: InputTable<string, boolean> = {
  name: "referencedCollision",
  input: (key, inputs) => inputs.factKeys?.("references").has(key) ?? false,
};

export const DEFINITION_ORDER: InputTable<string, readonly string[]> = {
  name: "definitionOrder",
  input: (type, inputs) => Object.freeze(Object.keys((own(inputs.context, type) as object | undefined) ?? {})),
  equal: sameStrings,
};

export const CONTEXT_TYPE: InputTable<string, boolean> = {
  name: "contextType",
  input: (type, inputs) => own(inputs.context, type) !== undefined,
};

export const CONTEXT_ENTRY: InputTable<readonly [type: string, name: string], boolean> = {
  name: "contextEntry",
  input: ([type, name], inputs) => own(own(inputs.context, type) as object | undefined, name) !== undefined,
};

export const MORPH_CHANNEL_PRESENT: InputTable<string, boolean> = {
  name: "morphChannelPresent",
  input: (_, inputs) => inputs.morphs !== undefined,
};

export const MORPH_CHANNEL_PART: InputTable<string, boolean> = {
  name: "morphChannelPart",
  input: (part, inputs) => own(inputs.morphs, part) !== undefined,
};

export const MORPH_CHANNEL_NAMES: InputTable<string, readonly string[]> = {
  name: "morphChannelNames",
  input: (part, inputs) => Object.freeze(Object.keys((own(inputs.morphs, part) as object | undefined) ?? {})),
  equal: sameStrings,
};

export const MORPH_CHANNEL_ENTRY: InputTable<readonly [part: string, name: string], unknown> = {
  name: "morphChannelEntry",
  input: ([part, name], inputs) => own(own(inputs.morphs, part) as object | undefined, name),
  equal: sameJson,
};

const picksOf = (inputs: ProjectInputs, picture: string): object | undefined =>
  own(own(inputs.morphs, "picks") as object | undefined, picture) as object | undefined;

export const MORPH_PICKS_PRESENT: InputTable<string, boolean> = {
  name: "morphPicksPresent",
  input: (picture, inputs) => picksOf(inputs, picture) !== undefined,
};

export const MORPH_PICKS_NAMES: InputTable<string, readonly string[]> = {
  name: "morphPicksNames",
  input: (picture, inputs) => Object.freeze(Object.keys(picksOf(inputs, picture) ?? {})),
  equal: sameStrings,
};

export const MORPH_PICKS_ENTRY: InputTable<readonly [picture: string, pick: string], unknown> = {
  name: "morphPicksEntry",
  input: ([picture, pick], inputs) => own(picksOf(inputs, picture), pick),
  equal: sameJson,
};
