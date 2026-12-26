import { setStructField } from "../../program/StructDefinition";
import { isStructMap } from "../syntax/inheritDefaults";
import type { DefineSite } from "../types/programTypes";

type Struct = Record<string, unknown>;
type Path = readonly string[];

export interface WrittenAmendment {
  readonly site: DefineSite;
  readonly replaces: boolean;
  readonly fields: Struct;
}

export interface SynthsByBlock {
  readonly defined: Struct | undefined;
  readonly amended: ReadonlyMap<DefineSite, Struct>;
}

interface Write {
  readonly path: Path;
  readonly value: unknown;
  readonly site: DefineSite;
}

const isWithin = (path: Path, ancestor: Path): boolean =>
  path.length > ancestor.length && ancestor.every((key, at) => path[at] === key);

const isSame = (path: Path, other: Path): boolean =>
  path.length === other.length && path.every((key, at) => other[at] === key);

function writesOf(fields: Struct, site: DefineSite, within: Path = []): Write[] {
  return Object.entries(fields).flatMap(([key, value]) => {
    const path = [...within, key];
    return isStructMap(value) && Object.keys(value).length > 0 ? writesOf(value, site, path) : [{ path, value, site }];
  });
}

function lastWrites(amendments: readonly WrittenAmendment[]): Write[] {
  let writes: Write[] = [];
  for (const { site, replaces, fields } of amendments) {
    if (replaces) writes = [];
    for (const write of writesOf(fields, site)) {
      const { path, value } = write;
      writes = writes.filter(
        (other) => !isSame(other.path, path) && !isWithin(path, other.path) && (isStructMap(value) || !isWithin(other.path, path)),
      );
      writes.push(write);
    }
  }
  return writes;
}

function withFieldOf(target: Struct, source: Struct, [key, ...rest]: Path): Struct {
  if (key === undefined) return target;
  const result = { ...target };
  const kept = Object.hasOwn(target, key) ? target[key] : undefined;
  const taken = Object.hasOwn(source, key) ? source[key] : undefined;
  if (isStructMap(kept) && isStructMap(taken)) setStructField(result, key, withFieldOf(kept, taken, rest));
  else if (taken === undefined) delete result[key];
  else setStructField(result, key, taken);
  return result;
}

const fieldAt = ([key, ...rest]: Path, value: unknown): Struct => {
  const field: Struct = {};
  if (key !== undefined) setStructField(field, key, rest.length > 0 ? fieldAt(rest, value) : value);
  return field;
};

export function synthsByBlock(
  resolved: Struct | undefined,
  inherited: Struct,
  amendments: readonly WrittenAmendment[],
): SynthsByBlock {
  let defined = amendments.some(({ replaces }) => replaces) ? undefined : resolved;
  const amended = new Map<DefineSite, Struct>(amendments.map(({ site }) => [site, inherited]));
  for (const { path, value, site } of lastWrites(amendments)) {
    if (defined) defined = withFieldOf(defined, inherited, path);
    amended.set(site, withFieldOf(amended.get(site)!, fieldAt(path, value), path));
  }
  return { defined, amended };
}
