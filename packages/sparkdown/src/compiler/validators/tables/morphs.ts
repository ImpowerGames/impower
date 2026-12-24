import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { effectiveMorph, morphAncestorsThrough, morphDefaults, type MorphLayer, type MorphLookups } from "../../morph/collectMorphDiagnostics";
import type { DerivedTable, InputTable, ProjectReadView, WrittenMorphInput } from "../contracts";
import { sameJson, sameStrings } from "../inputTables";

type Inherit = (base: any, override: any) => any;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === "object" && !Array.isArray(value);

export const WRITTEN_MORPH: InputTable<string, WrittenMorphInput | undefined> = {
  name: "writtenMorph",
  input: (name, inputs) => inputs.writtenMorphs?.get(name),
  equal: (a, b) => a === b || (!!a && !!b && a.parent === b.parent && sameJson(a.own, b.own)),
};

const NO_TYPES: readonly string[] = Object.freeze([]);

export const CONTEXT_TYPE_ORDER: InputTable<"", readonly string[]> = {
  name: "contextTypeOrder",
  input: (_, inputs) => inputs.contextTypeOrder ?? NO_TYPES,
  equal: sameStrings,
};

const morphLookups = (read: ProjectReadView): MorphLookups => ({
  written: (name) => read.get(WRITTEN_MORPH, name),
  typeOrder: () => read.get(CONTEXT_TYPE_ORDER, ""),
  has: (type, name) => read.has(type, name),
  entry: (type, name) => read.entry(type, name),
});

const morphAncestors = (read: ProjectReadView, name: string): MorphLayer[] => morphAncestorsThrough(morphLookups(read), name);

export interface MorphTables {
  effective: DerivedTable<string, Record<string, unknown> | undefined>;
  placed: DerivedTable<string, Record<string, unknown> | undefined>;
}

export const morphTables = (inherit: Inherit): MorphTables => {
  const effective: MorphTables["effective"] = {
    name: "effectiveMorph",
    compute: (name, read) => {
      const written = read.get(WRITTEN_MORPH, name);
      if (!written) return undefined;
      return effectiveMorph(
        morphDefaults(read.entry("morph", KIND_DEFAULTS), read.get(WRITTEN_MORPH, KIND_DEFAULTS)?.own, inherit),
        morphAncestors(read, name),
        written.own,
        inherit,
      );
    },
    equal: sameJson,
  };
  const placed: MorphTables["placed"] = {
    name: "placedMorph",
    compute: (name, read) => {
      const fields = read.get(effective, name);
      const compiled = read.entry("morph", name);
      if (!fields || !isRecord(compiled) || compiled["$extends"] === undefined) return undefined;
      return { ...fields, $type: compiled["$type"], $name: compiled["$name"], $extends: compiled["$extends"] };
    },
    equal: sameJson,
  };
  return { effective, placed };
};
