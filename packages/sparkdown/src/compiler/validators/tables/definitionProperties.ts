import { closeMatch, closeMatches } from "../../diagnostics/messageFormatting";
import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { LIST_ITEM } from "../../syntax/defineSyntax";
import { mergeShapes, shapeOfValue } from "../../syntax/definitionShapes";
import { isKeyframePosition } from "../../syntax/keyframePositions";
import { luauKeyText } from "../../syntax/ruleNames";
import { isStyleProperty } from "../../syntax/styleProperties";
import type { DefinitionLayer, DefinitionShape } from "../../types/definitionTypes";
import type { File } from "../../types/programTypes";
import type { DerivedTable, ProjectReadView } from "../contracts";
import { CONFIGURED_DEFINITIONS, DEFINED_ENTRY, DEFINITION_LAYERS, PROGRAM_FILE, sameJson } from "../inputTables";

export interface PropertyOwner {
  type: string;
  name?: string;
}

export interface KnownProperty {
  key: string;
  owner: PropertyOwner;
  ownedHere: boolean;
  amended?: boolean;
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
  amended?: boolean;
}

type DefinitionKey = readonly [amends: boolean, type: string, name: string, ...path: string[]];

const KEYFRAMES = "keyframes";

const ITEM = "0";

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

const optionalValues = (read: ProjectReadView, type: string, name: string): unknown[] => {
  const configured = read.get(CONFIGURED_DEFINITIONS, "optionals")?.[type];
  return [
    read.entry(type, `$optional:${name}`),
    read.entry(type, "$optional"),
    configured?.[`$optional:${name}`],
    configured?.["$optional"],
  ].filter(Boolean);
};

const typeLayers = (read: ProjectReadView, type: string, name: string): Layer[] => {
  const owner = { type };
  const layers: Layer[] = [];
  const add = (shape: DefinitionShape | undefined) => {
    if (shape) layers.push({ owner, own: false, shape, introduced: true });
  };
  const defaults = read.get(DEFINED_ENTRY, [type, "$default"]) ?? read.entry(type, "$default");
  const root = read.get(DEFINITION_LAYERS, [type, "$default"]);
  add(
    root?.builtin || root?.project || defaults
      ? mergeShapes(
          mergeShapes(root?.builtin?.shape, root?.project?.shape),
          defaults ? shapeOfValue(defaults) : undefined,
        )
      : undefined,
  );
  if (layers.length === 0) return layers;
  for (const optionals of optionalValues(read, type, name)) add(shapeOfValue(optionals));
  if (root?.amended?.shape) {
    layers.push({ owner, own: name === "$default", shape: root.amended.shape, introduced: true, amended: true });
  }
  return layers;
};

const namesInChain = (
  read: ProjectReadView,
  type: string,
  name: string,
  seen: Set<string> = new Set(),
): string[] => {
  if (seen.has(name)) return [];
  seen.add(name);
  const written = read.get(DEFINITION_LAYERS, [type, name]);
  const parents = [...(written?.builtin?.parents ?? []), ...(written?.project?.parents ?? [])];
  return [...parents.flatMap((parent) => namesInChain(read, type, parent, seen)), name];
};

const definitionLayers = (read: ProjectReadView, type: string, name: string, here: boolean): Layer[] => {
  const written = read.get(DEFINITION_LAYERS, [type, name]);
  const layerOf = (layer: DefinitionLayer | undefined, own: boolean): Layer[] =>
    layer?.shape ? [{ owner: { type, name }, own, shape: layer.shape, introduced: true }] : [];
  const amended = layerOf(written?.amended, here).map((layer): Layer => ({ ...layer, amended: true }));
  return [...layerOf(written?.builtin, false), ...layerOf(written?.project, here), ...amended];
};

const stepInto = (layers: readonly Layer[], segment: string): Layer[] => {
  const inner: Layer[] = [];
  let known = false;
  for (const layer of layers) {
    const keys = layer.shape.keys;
    const shape = keys && Object.hasOwn(keys, segment) ? keys[segment] : undefined;
    if (!shape) {
      if (layer.shape.items && isIndex(segment)) {
        inner.push({ ...layer, shape: layer.shape.items });
      }
      continue;
    }
    const declares = shape.declares === "own" || (shape.declares === "within" && layer.introduced);
    inner.push({ ...layer, shape, introduced: declares && !known });
    known ||= declares;
  }
  return inner;
};

const propertiesOf = (layers: readonly Layer[]): KnownProperty[] => {
  const properties = new Map<string, KnownProperty>();
  for (const { shape, introduced, owner, own, amended } of layers) {
    for (const [key, { declares }] of Object.entries(shape.keys ?? {})) {
      if (key.startsWith("$") || properties.has(key)) continue;
      if (declares === "own" || (declares === "within" && introduced)) {
        properties.set(key, { key, owner, ownedHere: own, ...(amended ? { amended } : {}) });
      }
    }
  }
  return [...properties.values()];
};

const chainOf = (read: ProjectReadView, amends: boolean, type: string, name: string): Layer[] => {
  const base = typeLayers(read, type, name);
  const layers =
    base.length > 0
      ? [...base, ...namesInChain(read, type, name).flatMap((link) => definitionLayers(read, type, link, link === name))]
      : base;
  return amends ? layers : layers.filter(({ own, amended }) => !(own && amended));
};

const knownAt = (layers: readonly Layer[], type: string, path: readonly string[]): KnownDefinitionProperties => {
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
};

export const KNOWN_PROPERTIES: DerivedTable<DefinitionKey, KnownDefinitionProperties> = {
  name: "knownDefinitionProperties",
  compute: ([amends, type, name, ...path], read) => {
    let layers = chainOf(read, amends, type, name);
    for (const segment of path) layers = stepInto(layers, segment);
    return knownAt(layers, type, path);
  },
  equal: sameJson,
};

export const PROPERTY_PATHS: DerivedTable<
  readonly [amends: boolean, type: string, name: string],
  readonly (readonly string[])[]
> = {
  name: "definitionPropertyPaths",
  compute: ([amends, type, name], read) => {
    const paths: string[][] = [];
    const walk = (layers: readonly Layer[], path: readonly string[]) => {
      for (const { key } of propertiesOf(layers)) {
        const inner = [...path, key];
        paths.push(inner);
        walk(stepInto(layers, key), inner);
      }
    };
    walk(chainOf(read, amends, type, name), []);
    return paths;
  },
  equal: sameJson,
};

const UNWRITABLE = /[\n\0]/;

const writeShape = (lines: string[], layers: readonly Layer[], type: string, path: readonly string[]): void => {
  const { open, properties } = knownAt(layers, type, path);
  if (open) lines.push("O");
  for (const { key } of properties) {
    const inner = stepInto(layers, key);
    if (UNWRITABLE.test(key)) {
      lines.push("O");
    } else if (knownAt(inner, type, [...path, key]).described) {
      lines.push(`N${key}`);
      writeShape(lines, inner, type, [...path, key]);
    } else {
      lines.push(`P${key}`);
    }
  }
  const items = stepInto(layers.filter(({ shape }) => shape.items !== undefined), ITEM);
  if (knownAt(items, type, [...path, ITEM]).described) {
    lines.push(type === "animation" && path.length === 1 && path[0] === KEYFRAMES ? "K" : "I");
    writeShape(lines, items, type, [...path, ITEM]);
  }
  lines.push("E");
};

const OWN: DefinitionShape = { declares: "own" };

const FILE_KEYS: Required<Record<Exclude<keyof File, "text">, DefinitionShape>> = {
  uri: OWN,
  type: OWN,
  name: OWN,
  ext: OWN,
  src: OWN,
  data: OWN,
  width: OWN,
  height: OWN,
  attribute_vocabulary: OWN,
  version: OWN,
  languageId: OWN,
};

const FILE_SHAPE: DefinitionShape = { keys: FILE_KEYS };

const readableLayers = (read: ProjectReadView, type: string, name: string): Layer[] => {
  const layers = chainOf(read, true, type, name);
  const src = ownValue(read.entry(type, name), "src");
  if (layers.length === 0 || typeof src !== "string" || !read.get(PROGRAM_FILE, src)) return layers;
  return [...layers, { owner: { type, name }, own: false, shape: FILE_SHAPE, introduced: true }];
};

export const TYPE_SHAPES: DerivedTable<string, string | undefined> = {
  name: "definitionTypeShapes",
  compute: (type, read) => {
    const lines = ["O"];
    const made = chainOf(read, true, type, KIND_DEFAULTS);
    if (knownAt(made, type, []).described) {
      lines.push("D");
      writeShape(lines, made, type, []);
    }
    for (const name of read.names(type)) {
      if (name.startsWith("$") || UNWRITABLE.test(name)) continue;
      const layers = readableLayers(read, type, name);
      if (!knownAt(layers, type, []).described) continue;
      lines.push(`N${name}`);
      writeShape(lines, layers, type, []);
    }
    return lines.length > 1 ? `${[...lines, "E"].join("\n")}\n` : undefined;
  },
  equal: (a, b) => a === b,
};

export const RECURSIVE_TYPES: DerivedTable<string, boolean> = {
  name: "recursiveTypes",
  compute: (type, read) => Boolean(ownValue(read.entry(type, "$default"), "$recursive")),
};

export const isRecursiveType = (read: ProjectReadView, type: string): boolean => read.get(RECURSIVE_TYPES, type);

const FIXED_FIELD_TYPES: ReadonlySet<string> = new Set(["framing", "morph", "texteffect"]);

export const hasFixedFields = (type: string): boolean => FIXED_FIELD_TYPES.has(type);

export const knownDefinitionProperties = (
  read: ProjectReadView,
  type: string,
  name: string,
  path: readonly string[] = [],
  amends = false,
): KnownDefinitionProperties => read.get(KNOWN_PROPERTIES, [amends, type, name, ...itemPath(type, path)]);

export const definedValue = (
  read: ProjectReadView,
  type: string,
  name: string,
  path: readonly string[],
): unknown => {
  const written = [read.entry(type, "$default"), ...optionalValues(read, type, name)].concat(
    namesInChain(read, type, name).map((link) => read.entry(type, link)),
  );
  const step = (value: unknown, segment: string): unknown =>
    Array.isArray(value) && isIndex(segment) ? value[0] : ownValue(value, segment);
  return written.map((value) => itemPath(type, path).reduce(step, value)).find((value) => value !== undefined);
};

export const knownProperty = (
  { properties, styled }: KnownDefinitionProperties,
  type: string,
  key: string,
): KnownProperty | undefined =>
  properties.find((property) => property.key === key) ??
  (styled && isStyleProperty(key) ? { key, owner: { type }, ownedHere: false } : undefined);

export interface PropertySuggestion {
  key: string;
  others?: readonly string[];
  path?: readonly string[];
  blocks?: readonly string[];
}

const isWithin = (block: readonly string[], path: readonly string[]): boolean =>
  block.every((segment, at) => path[at] === segment);

export const suggestedProperty = (
  read: ProjectReadView,
  type: string,
  name: string,
  path: readonly string[],
  key: string,
  amends = false,
): PropertySuggestion | undefined => {
  const known = knownDefinitionProperties(read, type, name, path, amends);
  if (known.listed) {
    const inItem = knownDefinitionProperties(read, type, name, [...path, ITEM], amends);
    const wanted = knownProperty(inItem, type, key)?.key ?? closeMatch(key, inItem.properties.map((property) => property.key));
    return wanted ? { key: wanted, path: [...path, ITEM, wanted], blocks: [LIST_ITEM] } : undefined;
  }
  const paths = read.get(PROPERTY_PATHS, [amends, type, name]).filter((place) => place.length > 1 && !isWithin(place, path));
  const placed = (wanted: string): PropertySuggestion | undefined => {
    const [found, ...others] = paths.filter((place) => place.at(-1) === wanted);
    if (!found || others.length > 0) return undefined;
    return { key: wanted, path: found, blocks: found.slice(isWithin(path, found) ? path.length : 0, -1).map(luauKeyText) };
  };
  const [here, ...others] = closeMatches(key, known.properties.map((property) => property.key));
  const elsewhere = closeMatch(key, new Set(paths.map((place) => place.at(-1)!)));
  return placed(key) ?? (here ? { key: here, ...(others.length > 0 ? { others } : {}) } : elsewhere ? placed(elsewhere) : undefined);
};
