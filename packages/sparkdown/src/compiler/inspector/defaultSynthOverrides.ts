import { setStructField } from "../../program/StructDefinition";
import { isStructMap } from "../syntax/inheritDefaults";
import type { DefineSite } from "../types/programTypes";
import type { FieldSources } from "../types/inspectionTypes";

type Struct = Record<string, unknown>;

export interface SynthOverride {
  readonly site: DefineSite;
  readonly fields: FieldSources;
}

export interface DefaultSynths {
  readonly authored: Struct;
  readonly overrides: ReadonlyMap<DefineSite, Struct>;
}

const isWithin = (path: string, ancestor: string): boolean => path.startsWith(`${ancestor}.`);

function writtenFields(fields: FieldSources): { path: string; merges: boolean }[] {
  const entries = Object.entries(fields);
  const lists = entries.filter(([, { kind }]) => kind === "list").map(([path]) => path);
  return entries
    .filter(([path]) => !lists.some((list) => isWithin(path, list)))
    .filter(([path, { kind }]) => kind !== "table" || !entries.some(([other]) => isWithin(other, path)))
    .map(([path, { kind }]) => ({ path, merges: kind === "table" }));
}

function lastWriters(overrides: readonly SynthOverride[]): Map<string, DefineSite> {
  const writers = new Map<string, DefineSite>();
  for (const { site, fields } of overrides) {
    for (const { path, merges } of writtenFields(fields)) {
      for (const other of [...writers.keys()]) {
        if (isWithin(path, other) || (!merges && isWithin(other, path))) writers.delete(other);
      }
      writers.set(path, site);
    }
  }
  return writers;
}

function withFieldOf(target: Struct, source: Struct, [key, ...rest]: readonly string[]): Struct {
  if (key === undefined) return target;
  const result = { ...target };
  const kept = Object.hasOwn(target, key) ? target[key] : undefined;
  const taken = Object.hasOwn(source, key) ? source[key] : undefined;
  if (isStructMap(kept) && isStructMap(taken)) setStructField(result, key, withFieldOf(kept, taken, rest));
  else if (taken === undefined) delete result[key];
  else setStructField(result, key, taken);
  return result;
}

export function defaultSynthsByWriter(
  resolved: Struct,
  builtin: Struct,
  overrides: readonly SynthOverride[],
): DefaultSynths {
  let authored = resolved;
  const own = new Map<DefineSite, Struct>(overrides.map(({ site }) => [site, builtin]));
  for (const [path, site] of lastWriters(overrides)) {
    const keys = path.split(".");
    authored = withFieldOf(authored, builtin, keys);
    own.set(site, withFieldOf(own.get(site) ?? builtin, resolved, keys));
  }
  return { authored, overrides: own };
}
