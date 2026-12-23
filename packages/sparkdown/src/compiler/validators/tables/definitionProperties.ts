import { closeMatch } from "../../diagnostics/messageFormatting";
import { mergeShapes, shapeOfValue } from "../../syntax/definitionShapes";
import { isKeyframePosition } from "../../syntax/keyframePositions";
import { isStyleProperty } from "../../syntax/styleProperties";
import type { DefinitionLayer, DefinitionShape } from "../../types/definitionTypes";
import type { DerivedTable, ProjectReadView } from "../contracts";
import { CONFIGURED_DEFINITIONS, DEFINITION_LAYERS, sameJson } from "../inputTables";

export interface PropertyOwner {
  type: string;
  name?: string;
}

export interface KnownProperty {
  key: string;
  owner: PropertyOwner;
  ownedHere: boolean;
  value: unknown;
}

export interface KnownDefinitionProperties {
  described: boolean;
  open: boolean;
  listed: boolean;
  styled: boolean;
  properties: readonly KnownProperty[];
}

interface Layer {
  owner: PropertyOwner;
  own: boolean;
  shape: DefinitionShape;
  introduced: boolean;
  value: unknown;
}

type DefinitionKey = readonly [type: string, name: string, ...path: string[]];

const KEYFRAMES = "keyframes";

const NOTHING_KNOWN: KnownDefinitionProperties = Object.freeze({
  described: false,
  open: false,
  listed: false,
  styled: false,
  properties: Object.freeze([]),
});

const ownValue = (value: unknown, key: string): unknown =>
  value !== null && typeof value === "object" && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined;

const isIndex = (segment: string): boolean => segment !== "" && !Number.isNaN(Number(segment));

const itemPath = (type: string, path: readonly string[]): readonly string[] =>
  type === "animation" && path[0] === KEYFRAMES && path[1] !== undefined && isKeyframePosition(path[1])
    ? [KEYFRAMES, "0", ...path.slice(2)]
    : path;

const typeLayers = (read: ProjectReadView, type: string, name: string): Layer[] => {
  const owner = { type };
  const layers: Layer[] = [];
  const add = (shape: DefinitionShape | undefined, value: unknown) => {
    if (shape) layers.push({ owner, own: false, shape, introduced: true, value });
  };
  const defaults = read.entry(type, "$default");
  const root = read.get(DEFINITION_LAYERS, [type, "$default"]);
  add(
    root?.builtin || root?.project || defaults
      ? mergeShapes(
          mergeShapes(root?.builtin?.shape, root?.project?.shape),
          defaults ? shapeOfValue(defaults) : undefined,
        )
      : undefined,
    defaults,
  );
  if (layers.length === 0) return layers;
  const configured = read.get(CONFIGURED_DEFINITIONS, "optionals")?.[type];
  for (const optionals of [
    read.entry(type, `$optional:${name}`),
    read.entry(type, "$optional"),
    configured?.[`$optional:${name}`],
    configured?.["$optional"],
  ]) {
    if (optionals) add(shapeOfValue(optionals), optionals);
  }
  return layers;
};

const definitionLayers = (
  read: ProjectReadView,
  type: string,
  name: string,
  here: boolean,
  seen: Set<string>,
): Layer[] => {
  if (seen.has(name)) return [];
  seen.add(name);
  const written = read.get(DEFINITION_LAYERS, [type, name]);
  const parents = [...(written?.builtin?.parents ?? []), ...(written?.project?.parents ?? [])];
  const layers = parents.flatMap((parent) => definitionLayers(read, type, parent, false, seen));
  const value = read.entry(type, name);
  const add = (layer: DefinitionLayer | undefined, own: boolean) => {
    if (layer?.shape) {
      layers.push({ owner: { type, name }, own, shape: layer.shape, introduced: true, value });
    }
  };
  add(written?.builtin, false);
  add(written?.project, here);
  return layers;
};

const stepInto = (layers: readonly Layer[], segment: string): Layer[] => {
  const inner: Layer[] = [];
  let known = false;
  for (const layer of layers) {
    const keys = layer.shape.keys;
    const shape = keys && Object.hasOwn(keys, segment) ? keys[segment] : undefined;
    if (!shape) {
      if (layer.shape.items && isIndex(segment)) {
        inner.push({
          ...layer,
          shape: layer.shape.items,
          value: Array.isArray(layer.value) ? layer.value[0] : undefined,
        });
      }
      continue;
    }
    const declares = shape.declares === "own" || (shape.declares === "within" && layer.introduced);
    inner.push({
      ...layer,
      shape,
      introduced: declares && !known,
      value: ownValue(layer.value, segment),
    });
    known ||= declares;
  }
  return inner;
};

const propertiesOf = (layers: readonly Layer[]): KnownProperty[] => {
  const properties = new Map<string, KnownProperty>();
  for (const { shape, introduced, owner, own, value } of layers) {
    for (const [key, { declares }] of Object.entries(shape.keys ?? {})) {
      if (key.startsWith("$") || properties.has(key)) continue;
      if (declares === "own" || (declares === "within" && introduced)) {
        properties.set(key, { key, owner, ownedHere: own, value: ownValue(value, key) });
      }
    }
  }
  return [...properties.values()];
};

const chainOf = (read: ProjectReadView, type: string, name: string): Layer[] => {
  const base = typeLayers(read, type, name);
  return base.length > 0 ? [...base, ...definitionLayers(read, type, name, true, new Set())] : base;
};

export const KNOWN_PROPERTIES: DerivedTable<DefinitionKey, KnownDefinitionProperties> = {
  name: "knownDefinitionProperties",
  compute: ([type, name, ...path], read) => {
    let layers = chainOf(read, type, name);
    for (const segment of path) layers = stepInto(layers, segment);
    if (layers.length === 0) return NOTHING_KNOWN;
    const properties = propertiesOf(layers);
    const listed = properties.length === 0 && layers.some(({ shape }) => shape.items !== undefined);
    return {
      described: listed || layers.some(({ shape }) => shape.keys !== undefined || shape.open === true),
      open: layers.some(({ shape }) => shape.open === true),
      listed,
      styled: type === "animation" && path.length === 2 && path[0] === KEYFRAMES,
      properties,
    };
  },
  equal: sameJson,
};

export const PROPERTY_PATHS: DerivedTable<readonly [type: string, name: string], readonly (readonly string[])[]> = {
  name: "definitionPropertyPaths",
  compute: ([type, name], read) => {
    const paths: string[][] = [];
    const walk = (layers: readonly Layer[], path: readonly string[]) => {
      for (const { key } of propertiesOf(layers)) {
        const inner = [...path, key];
        paths.push(inner);
        walk(stepInto(layers, key), inner);
      }
    };
    walk(chainOf(read, type, name), []);
    return paths;
  },
  equal: sameJson,
};

export const isRecursiveType = (read: ProjectReadView, type: string): boolean =>
  Boolean((read.entry(type, "$default") as Record<string, unknown> | undefined)?.["$recursive"]);

const FIXED_FIELD_TYPES: ReadonlySet<string> = new Set(["framing", "morph", "texteffect"]);

export const hasFixedFields = (type: string): boolean => FIXED_FIELD_TYPES.has(type);

export const knownDefinitionProperties = (
  read: ProjectReadView,
  type: string,
  name: string,
  path: readonly string[] = [],
): KnownDefinitionProperties => read.get(KNOWN_PROPERTIES, [type, name, ...itemPath(type, path)]);

export const knownProperty = (
  { properties, styled }: KnownDefinitionProperties,
  type: string,
  key: string,
): KnownProperty | undefined =>
  properties.find((property) => property.key === key) ??
  (styled && isStyleProperty(key) ? { key, owner: { type }, ownedHere: false, value: undefined } : undefined);

export interface PropertySuggestion {
  key: string;
  path?: readonly string[];
}

export const suggestedProperty = (
  read: ProjectReadView,
  type: string,
  name: string,
  known: KnownDefinitionProperties,
  key: string,
): PropertySuggestion | undefined => {
  const paths = read.get(PROPERTY_PATHS, [type, name]).filter((path) => path.length > 1);
  const placed = (wanted: string): PropertySuggestion | undefined => {
    const found = paths.filter((path) => path.at(-1) === wanted);
    return found.length === 1 ? { key: wanted, path: found[0]! } : undefined;
  };
  const here = closeMatch(key, known.properties.map((property) => property.key));
  const elsewhere = closeMatch(key, new Set(paths.map((path) => path.at(-1)!)));
  return placed(key) ?? (here ? { key: here } : elsewhere ? placed(elsewhere) : undefined);
};
