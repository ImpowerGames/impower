import { closeMatch, closeMatches, isFileAssetType } from "../../diagnostics/messageFormatting";
import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { isPictureKind, LIST_ITEM } from "../../syntax/defineSyntax";
import { joinNames, mergeNames, mergeShapes, shapeOfValue, takesAnyName } from "../../syntax/definitionShapes";
import { AUTHORED_NAME, fixedFieldPlaces, type FixedFields, fixedFieldsAt, fixedShapeBeside, hasFixedFields } from "../../syntax/fixedFields";
import { isKeyframePosition } from "../../syntax/keyframePositions";
import { luauKeyText } from "../../syntax/ruleNames";
import { inferredKindType, isInferredKind } from "../../typecheck/bridge/inferredKinds";
import { storyTextOf } from "../../../display/storyParts";
import { isStyleProperty } from "../../syntax/styleProperties";
import type { DefinitionLayer, DefinitionShape, WrittenNames } from "../../types/definitionTypes";
import type { File } from "../../types/programTypes";
import type { DerivedTable, ProjectReadView } from "../contracts";
import { EXPECTED_SELECTOR_TYPES, SCHEMA_SCALAR_TYPES } from "./declarationExpectations";
import { BUILTIN_VALUE, CONFIGURED_DEFINITIONS, DEFINED_ENTRY, DEFINITION_LAYERS, PROGRAM_FILE, sameJson, WRITTEN_VALUES } from "../inputTables";

export interface PropertyOwner {
  type: string;
  name?: string;
}

export interface KnownProperty {
  key: string;
  owner: PropertyOwner;
  ownedHere: boolean;
  amended?: boolean;
  openMarks?: number;
}

export interface OpenMark {
  name: string;
  amended: boolean;
}

export interface KnownDefinitionProperties {
  described: boolean;
  open: boolean;
  openMarks: readonly OpenMark[];
  listed: boolean;
  styled: boolean;
  properties: readonly KnownProperty[];
  written?: KnownWrittenNames;
}

export interface KnownWrittenNames {
  unknown?: true;
  kinds?: readonly string[];
  open: boolean;
  openKinds?: readonly string[];
  listed: boolean;
  keys: readonly string[];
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

export const ITEM = "0";

export const OPEN_KEY = "...";

export const ITEM_TYPE = "[]";

const NOTHING_KNOWN: KnownDefinitionProperties = Object.freeze({
  described: false,
  open: false,
  openMarks: Object.freeze([]),
  listed: false,
  styled: false,
  properties: Object.freeze([]),
});

export const ownValue = (value: unknown, key: string): unknown =>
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
  if (!root?.builtin && !root?.project && !defaults) return layers;
  const declared = mergeShapes(
    mergeShapes(root?.builtin?.shape, root?.project?.shape),
    defaults ? shapeOfValue(defaults) : undefined,
  );
  add(declared);
  add(fixedShapeBeside(type, declared));
  for (const optionals of optionalValues(read, type, name)) add(shapeOfValue(optionals));
  if (root?.amended?.shape) {
    layers.push({ owner, own: name === "$default", shape: root.amended.shape, introduced: true, amended: true });
  }
  return layers;
};

export const namesInChain = (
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
      if (layer.shape.items && (layer.shape.keyed || isIndex(segment))) {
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
  let openMarks = 0;
  for (const { shape, introduced, owner, own, amended } of layers) {
    const earlierMarks = openMarks;
    if (shape.open) openMarks++;
    for (const [key, { declares, precedesOpenMark }] of Object.entries(shape.keys ?? {})) {
      if (key.startsWith("$") || properties.has(key)) continue;
      if (declares === "own" || (declares === "within" && introduced)) {
        const marks = precedesOpenMark ? earlierMarks : openMarks;
        properties.set(key, { key, owner, ownedHere: own, ...(amended ? { amended } : {}), ...(marks > 0 ? { openMarks: marks } : {}) });
      }
    }
  }
  return [...properties.values()];
};

const writtenInside = (layers: readonly Layer[], { key, owner, amended }: KnownProperty): WrittenNames | undefined => {
  for (const layer of layers) {
    if (layer.owner !== owner || layer.amended !== amended || !layer.shape.keys || !Object.hasOwn(layer.shape.keys, key)) continue;
    const { written } = layer.shape.keys[key]!;
    if (written) return written;
  }
  return undefined;
};

const ANY_NAMES: WrittenNames = Object.freeze({ unknown: true });

const INSIDE_KINDS: WrittenNames = Object.freeze({ unknown: true, kinds: Object.freeze([]) });

const namesInside = (layers: readonly Layer[], names: WrittenNames | undefined, segment: string): WrittenNames | undefined => {
  if (names && (takesAnyName(names) || (names.kinds && names.open))) return ANY_NAMES;
  const found = namesWrittenInside(layers, names, segment);
  return names?.kinds ? mergeNames(found ?? {}, INSIDE_KINDS) : found;
};

const namesWrittenInside = (layers: readonly Layer[], names: WrittenNames | undefined, segment: string): WrittenNames | undefined => {
  const property = propertiesOf(layers).find(({ key }) => key === segment);
  const marks = layers.filter(({ shape }) => shape.open);
  const mark = marks.findIndex(({ shape }) => shape.openWritten);
  const marked = !property || (property.openMarks ?? 0) > mark ? marks[mark]?.shape.openWritten : undefined;
  const written = (property && writtenInside(layers, property)) ?? marked;
  const named = names?.keys && Object.hasOwn(names.keys, segment) ? names.keys[segment] : undefined;
  return joinNames(written, named ?? joinNames(isIndex(segment) ? names?.items : undefined, names?.open));
};

const knownNames = (names: WrittenNames | undefined): KnownWrittenNames | undefined => {
  if (!names) return undefined;
  const { unknown, kinds, keys, items, open } = names;
  if (!unknown && !keys && !items && !open) return undefined;
  return { ...(unknown ? { unknown } : {}), ...(kinds && !open ? { kinds } : {}), open: unknown === true || open !== undefined, ...(kinds && open?.kinds ? { openKinds: open.kinds } : {}), listed: items !== undefined, keys: Object.keys(keys ?? {}) };
};

const chainOf = (read: ProjectReadView, amends: boolean, type: string, name: string): Layer[] => {
  const base = typeLayers(read, type, name);
  const layers =
    base.length > 0 && name !== KIND_DEFAULTS
      ? [...base, ...namesInChain(read, type, name).flatMap((link) => definitionLayers(read, type, link, link === name))]
      : base;
  return amends ? layers : layers.filter(({ own, amended }) => !(own && amended));
};

export const writesProperty = (read: ProjectReadView, type: string, name: string, key: string): boolean =>
  chainOf(read, true, type, name).some(({ shape }) => Object.hasOwn(shape.keys ?? {}, key)) ||
  [KIND_DEFAULTS, ...namesInChain(read, type, name)].some((link) => read.get(WRITTEN_VALUES, [type, link]).some((written) => written.key === key));

const knownAt = (layers: readonly Layer[], type: string, path: readonly string[]): KnownDefinitionProperties => {
  if (layers.length === 0) return NOTHING_KNOWN;
  const properties = propertiesOf(layers);
  const listed = properties.length === 0 && layers.some(({ shape }) => shape.items !== undefined);
  const openMarks = layers.flatMap(({ shape, owner, amended = false }) => (shape.open ? [{ name: owner.name ?? KIND_DEFAULTS, amended }] : []));
  return {
    described: listed || layers.some(({ shape }) => shape.keys !== undefined || shape.open !== undefined),
    open: openMarks.length > 0,
    openMarks,
    listed,
    styled: type === "animation" && path.length === 2 && path[0] === KEYFRAMES,
    properties,
  };
};

export const KNOWN_PROPERTIES: DerivedTable<DefinitionKey, KnownDefinitionProperties> = {
  name: "knownDefinitionProperties",
  compute: ([amends, type, name, ...path], read) => {
    let layers = chainOf(read, amends, type, name);
    let names: WrittenNames | undefined;
    for (const segment of path) {
      names = namesInside(layers, names, segment);
      layers = stepInto(layers, segment);
    }
    const known = knownAt(layers, type, path);
    const written = known.styled ? undefined : knownNames(names);
    return written ? { ...known, written } : known;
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

export const UNWRITABLE = /[\n\0]/;

const NEXT_TYPE = "\u0001";
const ANY_TYPE = "x";
const SCALAR_TYPE = /^[nsbt]$/;

export type AnnotationOf = (type: string, name: string, path: readonly string[], amended: boolean) => string | undefined;

export interface DeclaredValue {
  text: string;
  type: string | undefined;
}

export interface WrittenTypes {
  annotationOf: AnnotationOf;
  declaredValue(type: string, name: string, path: readonly string[]): DeclaredValue | undefined;
}

export const MAKER = "init";

export interface ArgumentCounts {
  least: number;
  most: number | undefined;
  takesSelf: boolean;
}

export interface WrittenSignatures {
  functionAt(type: string, name: string, chain: readonly string[], path: readonly string[]): string | undefined;
  makerOf(type: string, chain: readonly string[]): string | undefined;
  countsAt(type: string, name: string, chain: readonly string[], path: readonly string[]): ArgumentCounts | undefined;
  makerCounts(type: string, chain: readonly string[]): ArgumentCounts | undefined;
  countsNamed(name: string): readonly ArgumentCounts[];
  givesFunctions(): boolean;
}

export interface PropertyTypes extends WrittenTypes, WrittenSignatures {
  read: ProjectReadView;
  heldLines(type: string, name: string): readonly string[];
  holdsValue(type: string, name: string, path: readonly string[]): boolean;
  found: Map<string, string>;
  ownNames: Map<string, string>;
  isKind(name: string): boolean;
}

const isNumber = (key: string): boolean => Number.isFinite(Number(key)) && String(Number(key)) === key;

const numberedValues = (value: unknown): unknown[] =>
  value !== null && typeof value === "object" ? Object.entries(value).flatMap(([key, held]) => (isNumber(key) ? [held] : [])) : [];

const valuesIn = (value: unknown, segment: string, isInBody: boolean): unknown[] => {
  if (Array.isArray(value) && isIndex(segment)) return value;
  const own = ownValue(value, segment);
  return segment === ITEM && !isInBody && own === undefined ? numberedValues(value) : [own];
};

const valuesAt = (value: unknown, path: readonly string[]): unknown[] =>
  path
    .reduce<unknown[]>((values, segment, depth) => values.flatMap((held) => valuesIn(held, segment, depth === 0)), [value])
    .filter((held) => held !== undefined && held !== null);

const SCALAR_CODES: Readonly<Record<string, string>> = { number: "n", string: "s", boolean: "b" };

const TIMES: Readonly<Record<string, readonly string[]>> = { animation: ["timing.delay", "timing.duration", "timing.end_delay"] };

export const isTime = (type: string, path: readonly string[]): boolean => Object.hasOwn(TIMES, type) && TIMES[type]!.includes(path.join("."));

const TYPE_NAME = /^[A-Za-z_]\w*$/;

const namedType = (name: string): string => (TYPE_NAME.test(name) ? `r${name}` : ANY_TYPE);

const typeOfValue = (value: unknown): string => {
  const scalar = storyTextOf(value) === undefined ? SCALAR_CODES[typeof value] : "t";
  if (scalar) return scalar;
  const named = ownValue(value, "$type");
  if (typeof named === "string") return namedType(named);
  return (Array.isArray(value) && listTypeOf(value)) || ANY_TYPE;
};

const listTypeOf = (values: readonly unknown[]): string | undefined => {
  const items = [...new Set(values.map(typeOfValue))].sort();
  return items.length > 0 && items.every((item) => SCALAR_TYPE.test(item)) ? `l${items.join("")}` : undefined;
};

const valueWritten = (read: ProjectReadView, type: string, declaredIn: string, amended: boolean): unknown =>
  (!amended && read.get(DEFINED_ENTRY, [type, declaredIn])) || read.entry(type, declaredIn);

interface OpenType {
  declaredIn: string;
  amended: boolean;
  written: string;
  mark: number;
}

const openTypeOf = ({ annotationOf }: PropertyTypes, type: string, marks: readonly OpenMark[], path: readonly string[]): OpenType | undefined => {
  for (const [mark, { name, amended }] of marks.entries()) {
    const annotation = annotationOf(type, name, [...path, OPEN_KEY], amended);
    if (annotation !== undefined) return { declaredIn: name, amended, written: `a${annotation}`, mark };
  }
  return undefined;
};

const holdsFor = (open: OpenType | undefined, property: KnownProperty | undefined): open is OpenType =>
  open !== undefined && (!property || (property.openMarks ?? 0) > open.mark);

const hasOwnTypes = (read: ProjectReadView, type: string, name: string): boolean =>
  read.entry(type, `$schema:${name}`) !== undefined ||
  read.entry(type, `$optional:${name}`) !== undefined ||
  read.get(CONFIGURED_DEFINITIONS, "optionals")?.[type]?.[`$optional:${name}`] !== undefined;

const ownNameOf = ({ read, ownNames }: PropertyTypes, type: string, name: string): string => {
  const key = `${type}${NEXT_TYPE}${name}`;
  let found = ownNames.get(key);
  if (found === undefined) ownNames.set(key, (found = hasOwnTypes(read, type, name) ? name : ""));
  return found;
};

const typeDeclaredAt = ({ read, declaredValue }: PropertyTypes, type: string, name: string, path: readonly string[]): string | undefined => {
  const declared = declaredValue(type, name, path);
  if (!declared) return undefined;
  const value = read.get(WRITTEN_VALUES, [type, name]).find(({ key, written }) => key === path.join(".") && written === declared.text)?.value;
  return value === undefined || value === null ? (declared.type ?? ANY_TYPE) : typeOfValue(value);
};

const propertyType = (types: PropertyTypes, type: string, name: string, property: KnownProperty, path: readonly string[], nested: boolean, open: OpenType | undefined): string => {
  const openType = holdsFor(open, property) ? open.written : "";
  const place = [type, property.owner.name ?? KIND_DEFAULTS, ownNameOf(types, type, name), property.amended ? "amended" : "", nested ? "nested" : "", openType, ...path].join(NEXT_TYPE);
  let found = types.found.get(place);
  if (found === undefined) types.found.set(place, (found = typeWritten(types, type, name, property, path, nested, openType)));
  return found;
};

const kindSetBy = (types: PropertyTypes, type: string, declaredIn: string, path: readonly string[], [first, ...others]: ReadonlySet<string>): string | undefined => {
  if (!first?.startsWith("r") || others.length > 0) return undefined;
  const kind = first.slice(1);
  return types.isKind(kind) && !isBuiltinAt(types.read, type, [declaredIn], path) ? inferredKindType(kind) : undefined;
};

const typeOfUnset = (type: string, nested: boolean, optional: boolean): string => (nested && optional && hasFixedFields(type) ? ANY_TYPE : "");

const isItem = (path: readonly string[], depth: number): boolean => depth > 0 && path[depth] === ITEM;

const hasTypedItem = ({ annotationOf }: PropertyTypes, type: string, { name, amended }: NamedIn, path: readonly string[], depth: number): boolean =>
  isItem(path, depth) && annotationOf(type, name, [...path.slice(0, depth + 1), ITEM_TYPE], amended) !== undefined;

const typeWritten = (
  types: PropertyTypes,
  type: string,
  name: string,
  { owner, amended = false }: KnownProperty,
  path: readonly string[],
  nested: boolean,
  openType: string,
): string => {
  const { read, annotationOf } = types;
  const declaredIn = owner.name ?? KIND_DEFAULTS;
  const annotation = annotationOf(type, declaredIn, path, amended);
  if (annotation !== undefined) return `a${annotation}`;
  if (path.slice(0, -1).some((_, depth) => hasTypedItem(types, type, { name: declaredIn, amended }, path, depth))) return ANY_TYPE;
  if (openType) return openType;
  const written = valueWritten(read, type, declaredIn, amended);
  let declared = valuesAt(written, path);
  const optional = declared.length === 0 && owner.name === undefined;
  if (optional) declared = optionalValues(read, type, name).map((value) => valuesAt(value, path)).find((values) => values.length > 0) ?? [];
  const typeDeclared = amended && !nested ? typeDeclaredAt(types, type, declaredIn, path) : undefined;
  if (declared.length === 0 && !typeDeclared) return typeOfUnset(type, nested, optional);
  const at = [type, name, path.join(".")] as const;
  const others = [
    ...(read.get(SCHEMA_SCALAR_TYPES, at) ?? []).flatMap((scalar) => SCALAR_CODES[scalar] ?? []),
    ...read.get(EXPECTED_SELECTOR_TYPES, at).map(namedType),
    ...(isTime(type, path) ? [SCALAR_CODES["number"]!, SCALAR_CODES["string"]!] : []),
  ];
  const given = typeDeclared ? [typeDeclared] : declared.map(typeOfValue);
  const inferred = optional ? undefined : kindSetBy(types, type, declaredIn, path, new Set([...given, ...others]));
  if (inferred) return inferred;
  if (nested) return others.some((other) => other !== ANY_TYPE) ? ANY_TYPE : "";
  const found = [...new Set([...given, ...others])];
  if (found.includes(ANY_TYPE)) return optional ? "" : ANY_TYPE;
  return [...found.sort(), ...(optional ? ["?"] : [])].join(NEXT_TYPE);
};

export const chainNames = (read: ProjectReadView, type: string, name: string): string[] => [...new Set([KIND_DEFAULTS, ...namesInChain(read, type, name)])];

const isBuiltinAt = (read: ProjectReadView, type: string, chain: readonly string[], path: readonly string[]): boolean =>
  chain.some((name) => {
    let shape = read.get(DEFINITION_LAYERS, [type, name])?.builtin?.shape;
    for (const key of path) shape = shape?.keys && Object.hasOwn(shape.keys, key) ? shape.keys[key] : undefined;
    return shape !== undefined;
  });

const functionType = (types: PropertyTypes, type: string, name: string, path: readonly string[]): string => {
  const chain = chainNames(types.read, type, name);
  const written = types.functionAt(type, name, chain, path);
  return written !== undefined && !isBuiltinAt(types.read, type, chain, path) ? written : "";
};

export const functionCounts = (types: PropertyTypes, type: string, name: string, path: readonly string[]): ArgumentCounts | undefined => {
  const chain = chainNames(types.read, type, name);
  const counts = types.countsAt(type, name, chain, path);
  return counts && !isBuiltinAt(types.read, type, chain, path) && !expectedType(types, type, name, path) ? counts : undefined;
};

export const makerCounts = (types: PropertyTypes, type: string, name: string): ArgumentCounts | undefined => {
  const counts = types.makerCounts(type, chainNames(types.read, type, name));
  return counts && !expectedType(types, type, name, [MAKER]) ? counts : undefined;
};

const writeMaker = (lines: string[], types: PropertyTypes, type: string, name: string): void => {
  const maker = types.makerOf(type, chainNames(types.read, type, name));
  if (maker !== undefined) lines.push(`C${maker}`);
};

const fieldNames = (value: unknown): string[] =>
  value === null || typeof value !== "object" || Array.isArray(value) ? [] : Object.keys(value).filter((key) => !key.startsWith("$") && !UNWRITABLE.test(key));

const writeFields = (lines: string[], values: readonly unknown[]): void => {
  for (const key of new Set(values.flatMap(fieldNames))) {
    const held = values.map((value) => ownValue(value, key));
    const nested = held.some((value) => fieldNames(value).length > 0);
    lines.push(`${nested ? "N" : "P"}${key}`);
    if (nested) writeFields(lines, held);
  }
  lines.push("E");
};

const changesToHeld = (read: ProjectReadView, type: string, name: string, path: readonly string[], written: string): unknown[] => {
  if (!isInferredKind(written) && !written.startsWith("a")) return [];
  const changes = chainNames(read, type, name).map((link) => path.reduce(ownValue, read.entry(type, link)));
  if (!changes.some((value) => fieldNames(value).length > 0)) return [];
  return isInferredKind(written) || knownDefinitionProperties(read, type, name, path, true).written?.unknown ? changes : [];
};

const mayLack = ({ read, holdsValue }: PropertyTypes, type: string, { key, owner, amended = false }: KnownProperty, path: readonly string[], nested: boolean): boolean => {
  if (!nested && !path.includes(ITEM)) return false;
  const declaredIn = owner.name ?? KIND_DEFAULTS;
  const written = valueWritten(read, type, declaredIn, amended);
  return valuesAt(written, path).some((around) => (ownValue(around, key) ?? undefined) === undefined) && !holdsValue(type, declaredIn, [...path, key]);
};

const isWritable = (key: string): boolean => !key.startsWith("$") && !UNWRITABLE.test(key);

const declaresInside = (layers: readonly Layer[]): boolean =>
  propertiesOf(layers).length > 0 || entriesOf(layers).length > 0 || (layers.some(({ shape }) => shape.items) && declaresInside(stepInto(layers, ITEM)));

const entriesOf = (layers: readonly Layer[]): string[] => {
  const known = new Set(propertiesOf(layers).map(({ key }) => key));
  const keys = new Set(layers.flatMap(({ shape }) => Object.keys(shape.keys ?? {})));
  return [...keys].filter((key) => !known.has(key) && isWritable(key) && declaresInside(stepInto(layers, key)));
};

const isAddedByDefinition = (layers: readonly Layer[], key: string): boolean =>
  layers.some(({ shape, owner, amended, introduced }) => {
    const declares = owner.name !== undefined || amended ? ownValue(ownValue(shape.keys, key), "declares") : undefined;
    return declares === "own" || (declares === "within" && introduced);
  });

const writeEntriesAndItems = (lines: string[], types: PropertyTypes, layers: readonly Layer[], type: string, name: string, path: readonly string[], isWritten: boolean): void => {
  for (const key of isWritten ? entriesOf(layers) : []) {
    lines.push(`A${key}`);
    writeShape(lines, types, stepInto(layers, key), type, name, [...path, key], true);
  }
  const listing = layers.filter(({ shape }) => shape.items !== undefined);
  const items = stepInto(listing, ITEM);
  if (knownAt(items, type, [...path, ITEM]).described) {
    const isKeyed = (type === "animation" && path.length === 1 && path[0] === KEYFRAMES) || listing.some(({ shape }) => shape.keyed);
    lines.push(isKeyed ? "K" : "I");
    writeShape(lines, types, items, type, name, [...path, ITEM], isWritten);
  }
};

const writeShape = (lines: string[], types: PropertyTypes, layers: readonly Layer[], type: string, name: string, path: readonly string[], isWritten = false): void => {
  const { openMarks, properties } = knownAt(layers, type, path);
  const open = openTypeOf(types, type, openMarks, path);
  if (openMarks.length > 0) lines.push(`O${open?.written ?? ""}`);
  for (const property of properties) {
    const { key } = property;
    const inner = stepInto(layers, key);
    const at = [...path, key];
    const nested = knownAt(inner, type, at).described;
    if (UNWRITABLE.test(key)) {
      lines.push("O");
      continue;
    }
    const found = propertyType(types, type, name, property, at, nested, open);
    const holdsValue = () => types.holdsValue(type, property.owner.name ?? KIND_DEFAULTS, at);
    const written = nested || (found && found !== ANY_TYPE) ? found : functionType(types, type, name, at) || found || (holdsValue() ? ANY_TYPE : "");
    if (written) lines.push(`T${written}`);
    const changes = nested ? [] : changesToHeld(types.read, type, name, at, written);
    if (mayLack(types, type, property, path, nested)) lines.push("Q");
    if (isWritten && isAddedByDefinition(layers, key)) lines.push("W");
    lines.push(`${nested || changes.length > 0 ? "N" : "P"}${key}`);
    if (nested) writeShape(lines, types, inner, type, name, at, isWritten || written.startsWith("a"));
    if (changes.length > 0) writeFields(lines, changes);
  }
  writeEntriesAndItems(lines, types, layers, type, name, path, isWritten || open !== undefined);
  lines.push("E");
};

export interface NamedIn {
  name: string;
  amended: boolean;
}

export interface ExpectedType {
  declaredIn: string;
  path: readonly string[];
  inner: readonly string[];
  written: string;
  amended: boolean;
  namedIn: NamedIn | undefined;
  isBesideNames?: true;
}

const isPlainTable = (value: unknown): boolean => typeof value === "object" && storyTextOf(value) === undefined && ownValue(value, "$type") === undefined;

const mayBeScalarItem = ({ read }: PropertyTypes, type: string, { name, amended }: NamedIn, path: readonly string[]): boolean =>
  valuesAt(valueWritten(read, type, name, amended), path).some((value) => !isPlainTable(value));

const scalarItemType = ({ read }: PropertyTypes, type: string, block: NamedIn, path: readonly string[], namedIn: NamedIn | undefined): ExpectedType | undefined => {
  const { name: declaredIn, amended } = block;
  const written = isItem(path, path.length - 1) ? listTypeOf(valuesAt(valueWritten(read, type, declaredIn, amended), path)) : undefined;
  return written ? { declaredIn, amended, written, path: path.slice(0, -1), inner: [ITEM], namedIn, isBesideNames: true } : undefined;
};

const isInTableItem = (types: PropertyTypes, type: string, block: NamedIn, path: readonly string[], depth: number): boolean =>
  depth > 0 && isIndex(path[depth]!) && !(depth === path.length - 1 && mayBeScalarItem(types, type, block, path));

const placedIn = ({ owner, amended = false }: KnownProperty): NamedIn => ({ name: owner.name ?? KIND_DEFAULTS, amended });

export const holdsZero = (read: ProjectReadView, type: string, { name, amended }: NamedIn, path: readonly string[]): boolean =>
  valuesAt(valueWritten(read, type, name, amended), path).some((value) => !Array.isArray(value) && ownValue(value, ITEM) !== undefined);

interface Side {
  depth: number;
  isZero: boolean;
}

const sideAt = (path: readonly string[], depth: number, isItemHere: boolean, property: KnownProperty | undefined): Side[] =>
  isItemHere || (property && isItem(path, depth)) ? [{ depth, isZero: !isItemHere }] : [];

interface Place {
  block: NamedIn;
  path: readonly string[];
  depth: number;
  isItem: boolean;
  sides: readonly Side[];
}

const propertyAt = (types: PropertyTypes, type: string, { properties }: KnownDefinitionProperties, { block, path, depth, isItem, sides }: Place): KnownProperty | "unsure" | undefined => {
  const { read } = types;
  const property = properties.find(({ key }) => key === path[depth]);
  if (property && !isItem) return sides.every((side) => holdsZero(read, type, placedIn(property), path.slice(0, side.depth)) === side.isZero) ? property : "unsure";
  return (property && holdsZero(read, type, block, path.slice(0, depth))) || hasTypedItem(types, type, block, path, depth) ? "unsure" : undefined;
};

export const expectedType = (types: PropertyTypes, type: string, name: string, path: readonly string[], zeros: readonly boolean[] = []): ExpectedType | undefined => {
  const { read } = types;
  const at = itemPath(type, path);
  let declaredIn = KIND_DEFAULTS;
  let amended = false;
  let written = "";
  let lastNamedIn: NamedIn | undefined;
  const sides: Side[] = [];
  for (let depth = 0; depth < at.length; depth++) {
    const block = { name: declaredIn, amended };
    const known = knownDefinitionProperties(read, type, name, at.slice(0, depth), true);
    const isItemHere = isItem(at, depth) && zeros[depth] === false;
    const property = propertyAt(types, type, known, { block, path: at, depth, isItem: isItemHere, sides });
    if (property === "unsure") return undefined;
    sides.push(...sideAt(at, depth, isItemHere, property));
    const open = openTypeOf(types, type, known.openMarks, at.slice(0, depth));
    const place = at.slice(0, depth + 1);
    const nested = knownDefinitionProperties(read, type, name, place, true).described;
    if (!property && !open) {
      if (nested && isInTableItem(types, type, block, at, depth)) continue;
      return depth === at.length - 1 ? scalarItemType(types, type, block, at, lastNamedIn) : undefined;
    }
    const namedIn = property && placedIn(property);
    written = property ? propertyType(types, type, name, property, place, nested, open) : open!.written;
    if (holdsFor(open, property) && written === open.written) {
      return { declaredIn: open.declaredIn, amended: open.amended, written, path: [...at.slice(0, depth), OPEN_KEY], inner: at.slice(depth + 1), namedIn };
    }
    ({ name: declaredIn, amended } = namedIn!);
    const isList = !nested && written.startsWith("l");
    if (isList && hasTypedItem(types, type, { name: declaredIn, amended }, at, depth + 1)) return undefined;
    if (written.startsWith("a") || isInferredKind(written) || isList) return { declaredIn, amended, written, path: place, inner: at.slice(depth + 1), namedIn };
    if (written === ANY_TYPE || (!written && !nested)) return undefined;
    lastNamedIn = namedIn;
  }
  return { declaredIn, amended, written, path: at, inner: [], namedIn: lastNamedIn };
};

export const propertyOwner = (read: ProjectReadView, type: string, name: string, path: readonly string[]): NamedIn | undefined => {
  let owner: NamedIn | undefined;
  for (const [depth, key] of path.entries()) {
    const known = knownDefinitionProperties(read, type, name, path.slice(0, depth), true);
    const property = known.properties.find((property) => property.key === key);
    if (!property) return known.described ? undefined : owner;
    owner = { name: property.owner.name ?? KIND_DEFAULTS, amended: property.amended ?? false };
  }
  return owner;
};

const OWN: DefinitionShape = { declares: "own" };

type PictureFileKey = "data" | "width" | "height" | "unsized" | "attribute_vocabulary";

const FILE_KEYS: Required<Record<Exclude<keyof File, "text" | PictureFileKey>, DefinitionShape>> = {
  uri: OWN,
  type: OWN,
  name: OWN,
  ext: OWN,
  src: OWN,
  version: OWN,
  languageId: OWN,
};

const PICTURE_FILE_KEYS: typeof FILE_KEYS & Record<PictureFileKey, DefinitionShape> = {
  ...FILE_KEYS,
  data: OWN,
  width: OWN,
  height: OWN,
  unsized: OWN,
  attribute_vocabulary: OWN,
};

const fileKeysOf = (type: string): Readonly<Record<string, DefinitionShape>> =>
  isPictureKind(type) ? PICTURE_FILE_KEYS : FILE_KEYS;

export const mayComeFromFile = (type: string, key: string): boolean => isFileAssetType(type) && Object.hasOwn(fileKeysOf(type), key);

const readableLayers = (read: ProjectReadView, type: string, name: string): Layer[] => {
  const layers = chainOf(read, true, type, name);
  const src = ownValue(read.entry(type, name), "src");
  if (layers.length === 0 || typeof src !== "string" || !read.get(PROGRAM_FILE, src)) return layers;
  return [...layers, { owner: { type, name }, own: false, shape: { keys: fileKeysOf(type) }, introduced: true }];
};

export const definitionTypeShape = (types: PropertyTypes, type: string): string | undefined => {
  const { read } = types;
  const lines = ["O"];
  const made = chainOf(read, true, type, KIND_DEFAULTS);
  if (knownAt(made, type, []).described) {
    lines.push("D");
    writeMaker(lines, types, type, KIND_DEFAULTS);
    lines.push(...types.heldLines(type, KIND_DEFAULTS));
    writeShape(lines, types, made, type, KIND_DEFAULTS, []);
  }
  for (const name of read.names(type)) {
    if (name.startsWith("$") || UNWRITABLE.test(name)) continue;
    const layers = readableLayers(read, type, name);
    if (!knownAt(layers, type, []).described) continue;
    lines.push(`N${name}`);
    writeMaker(lines, types, type, name);
    lines.push(...types.heldLines(type, name));
    writeShape(lines, types, layers, type, name, []);
  }
  return lines.length > 1 ? `${[...lines, "E"].join("\n")}\n` : undefined;
};

export const RECURSIVE_TYPES: DerivedTable<string, boolean> = {
  name: "recursiveTypes",
  compute: (type, read) => Boolean(ownValue(read.entry(type, "$default"), "$recursive")),
};

export const isRecursiveType = (read: ProjectReadView, type: string): boolean => read.get(RECURSIVE_TYPES, type);

export const fixedFieldsIn = (type: string, path: readonly string[]): FixedFields | undefined =>
  fixedFieldsAt(type, path.map((segment) => (segment === ITEM ? LIST_ITEM : segment)));

export const knownDefinitionProperties = (
  read: ProjectReadView,
  type: string,
  name: string,
  path: readonly string[] = [],
  amends = false,
): KnownDefinitionProperties => read.get(KNOWN_PROPERTIES, [amends, type, name, ...itemPath(type, path)]);

export const readableProperties = (read: ProjectReadView, type: string, name: string, path: readonly string[]): KnownDefinitionProperties =>
  isFileAssetType(type)
    ? knownAt(path.reduce<readonly Layer[]>(stepInto, readableLayers(read, type, name)), type, path)
    : knownDefinitionProperties(read, type, name, path, true);

export const isBuiltinList = (
  read: ProjectReadView,
  type: string,
  name: string,
  path: readonly string[],
): boolean =>
  [
    read.get(BUILTIN_VALUE, [type, "$default"]),
    read.get(BUILTIN_VALUE, [type, name]),
    ...optionalValues(read, type, name),
  ].some((value) => valuesAt(value, path).some(Array.isArray));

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

export const isNamedByType = ({ written }: KnownDefinitionProperties, key: string): boolean =>
  written !== undefined && (written.keys.includes(key) || (written.listed && isIndex(key)));

export const takesNewKeys = ({ open, written }: KnownDefinitionProperties): boolean => open || written?.open === true;

export const leavesNamesToChecker = ({ open, written }: KnownDefinitionProperties): boolean => !open && written?.unknown === true;

export interface PropertySuggestion {
  key: string;
  others?: readonly string[];
  path?: readonly string[];
  blocks?: readonly string[];
}

const FIXED_BLOCKS: ReadonlyMap<string, string> = new Map([[ITEM, LIST_ITEM], [AUTHORED_NAME, AUTHORED_NAME]]);

export const suggestedFixedField = (type: string, path: readonly string[], key: string): PropertySuggestion | undefined => {
  const { names, entry } = fixedFieldsIn(type, path)!;
  const places = fixedFieldPlaces(type).map((place) => place.map((segment) => (segment === LIST_ITEM ? ITEM : segment)));
  const placed = (wanted: string): PropertySuggestion | undefined => {
    const [found, ...others] = places.filter((place) => place.at(-1) === wanted);
    if (!found || found.length === 1 || others.length > 0 || isWithin(found, path)) return undefined;
    const blocks = found.slice(isWithin(path, found) ? path.length : 0, -1);
    return { key: wanted, path: found, blocks: blocks.map((segment) => FIXED_BLOCKS.get(segment) ?? luauKeyText(segment)) };
  };
  const inEntry = entry === undefined ? [] : fixedFieldsIn(type, [...path, entry])!.names;
  const entered = (wanted: string): PropertySuggestion => ({ key: wanted, path: [...path, entry === LIST_ITEM ? ITEM : entry!, wanted], blocks: [entry!] });
  if (inEntry.includes(key)) return entered(key);
  const exact = placed(key);
  if (exact) return exact;
  const [here, ...others] = closeMatches(key, names);
  if (here) return { key: here, ...(others.length > 0 ? { others } : {}) };
  const within = closeMatch(key, inEntry);
  if (within) return entered(within);
  const elsewhere = closeMatch(key, places.map((place) => place.at(-1)!));
  return elsewhere ? placed(elsewhere) : undefined;
};

const isWithin = (block: readonly string[], path: readonly string[]): boolean =>
  block.every((segment, at) => path[at] === segment);

export const suggestedProperty = (
  read: ProjectReadView,
  type: string,
  name: string,
  path: readonly string[],
  key: string,
  amends = false,
  added: readonly string[] = [],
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
  const [here, ...others] = closeMatches(key, [...known.properties.map((property) => property.key), ...added]);
  const elsewhere = closeMatch(key, new Set(paths.map((place) => place.at(-1)!)));
  return placed(key) ?? (here ? { key: here, ...(others.length > 0 ? { others } : {}) } : elsewhere ? placed(elsewhere) : undefined);
};
