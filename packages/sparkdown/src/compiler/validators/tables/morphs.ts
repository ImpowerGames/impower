import { effectiveMorph, type MorphLayer } from "../../morph/collectMorphDiagnostics";
import { plainPoseStates } from "../../morph/readMorphBody";
import type { DerivedTable, InputTable, ProjectReadView, WrittenMorphInput } from "../contracts";
import { sameJson } from "../inputTables";

type Inherit = (base: any, override: any) => any;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === "object" && !Array.isArray(value);

export const WRITTEN_MORPH: InputTable<string, WrittenMorphInput | undefined> = {
  name: "writtenMorph",
  input: (name, inputs) => inputs.writtenMorphs?.get(name),
  equal: (a, b) => a === b || (!!a && !!b && a.parent === b.parent && a.unread === b.unread && sameJson(a.own, b.own)),
};

const compiledAncestor = (
  read: ProjectReadView,
  name: string,
): { struct: Record<string, unknown>; parent?: string } | undefined => {
  if (name.startsWith("$")) return undefined;
  const direct = read.entry("morph", name);
  if (isRecord(direct)) return { struct: plainPoseStates(direct) };
  for (const type of read.types()) {
    if (type === "morph" || !read.has(type, name)) continue;
    const struct = read.entry(type, name);
    if (isRecord(struct) && struct["$type"] === type) {
      return { struct: plainPoseStates(struct), parent: type };
    }
  }
  return undefined;
};

const morphAncestors = (read: ProjectReadView, name: string): MorphLayer[] => {
  const layers: MorphLayer[] = [];
  let unconfirmed: MorphLayer[] = [];
  const seen = new Set<string>([name]);
  let current = read.get(WRITTEN_MORPH, name)?.parent;
  while (current && !seen.has(current)) {
    seen.add(current);
    const written = read.get(WRITTEN_MORPH, current);
    if (written) {
      layers.push(...unconfirmed, { name: current, struct: written.own, written: true });
      unconfirmed = [];
      current = written.parent;
      continue;
    }
    const found = compiledAncestor(read, current);
    if (!found) break;
    unconfirmed.push({ name: current, struct: found.struct, written: false });
    if (found.parent === undefined) {
      layers.push(...unconfirmed);
      unconfirmed = [];
      break;
    }
    current = found.parent;
  }
  return layers;
};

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
      const base = read.entry("morph", "$default");
      return effectiveMorph(isRecord(base) ? base : undefined, morphAncestors(read, name), written.own, inherit);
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
