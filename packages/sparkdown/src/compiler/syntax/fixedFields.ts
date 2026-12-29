import type { DefinitionShape } from "../types/definitionTypes";
import { LIST_ITEM } from "./defineSyntax";
import { mergeShapes } from "./definitionShapes";
import { holdsKeyframes, isKeyframePosition } from "./keyframePositions";
import { MORPH_LISTED_PLACES, morphFieldNames, morphFieldPlaces, takesMorphName } from "./morphFieldForms";
import { TEXT_EFFECT_FIELDS, TEXT_EFFECT_KEYFRAME_FIELDS, TIMELINE_TIMING_FIELDS } from "./textEffectFields";

export const FRAMING_FIELDS: ReadonlySet<string> = new Set(["x", "y", "zoom"]);

export const AUTHORED_NAME = "…";

const KEYFRAME_ENDS: readonly string[] = ["from", "to"];

type Path = readonly string[];

interface FixedKind {
  namesAt(path: Path): readonly string[];
  places: readonly Path[];
  listedPlaces?: readonly Path[];
  takesName?(path: Path, holdsScalar: boolean): boolean;
}

const kindOfFields = (fieldsIn: readonly (readonly [place: Path, names: Iterable<string>])[]): FixedKind => {
  const fields = fieldsIn.map(([place, names]) => ({ place, names: [...names] }));
  return {
    namesAt: (path) => fields.find(({ place }) => place.length === path.length && place.every((segment, at) => segment === path[at]))?.names ?? [],
    places: fields.flatMap(({ place, names }) => names.map((name) => [...place, name])),
  };
};

const FIXED_KINDS: ReadonlyMap<string, FixedKind> = new Map([
  ["framing", kindOfFields([[[], FRAMING_FIELDS]])],
  ["morph", { namesAt: morphFieldNames, places: morphFieldPlaces(AUTHORED_NAME), listedPlaces: MORPH_LISTED_PLACES, takesName: takesMorphName }],
  [
    "texteffect",
    kindOfFields([
      [[], TEXT_EFFECT_FIELDS],
      [["timing"], TIMELINE_TIMING_FIELDS],
      [["keyframes", LIST_ITEM], TEXT_EFFECT_KEYFRAME_FIELDS],
    ]),
  ],
]);

const shapeOfPlace = ([segment, ...inner]: Path): DefinitionShape => {
  if (segment === undefined) return {};
  const inside = shapeOfPlace(inner);
  if (segment === LIST_ITEM) return { items: inside };
  return segment === AUTHORED_NAME ? { items: inside, keyed: true } : { keys: { [segment]: { ...inside, declares: "own" } } };
};

const FIXED_SHAPES: ReadonlyMap<string, DefinitionShape> = new Map(
  [...FIXED_KINDS].map(([type, { places, listedPlaces = [] }]) => [type, [...places, ...listedPlaces].map(shapeOfPlace).reduce(mergeShapes)]),
);

export interface FixedFields {
  names: readonly string[];
  entry: string | undefined;
  takes(key: string, holdsScalar?: boolean): boolean;
}

const entryAt = ({ places }: FixedKind, path: Path): string | undefined =>
  [LIST_ITEM, AUTHORED_NAME].find((entry) => {
    const inside = [...path, entry];
    return places.some((place) => place.length > inside.length && inside.every((segment, at) => segment === place[at]));
  });

export const hasFixedFields = (type: string): boolean => FIXED_KINDS.has(type);

export const fixedFieldPlaces = (type: string): readonly Path[] => FIXED_KINDS.get(type)?.places ?? [];

const isLeaf = ({ keys, items }: DefinitionShape): boolean => !keys && !items;

const besideDeclared = (fixed: DefinitionShape, declared: DefinitionShape): DefinitionShape => {
  if (!fixed.keys) return fixed;
  const keys = Object.entries(fixed.keys).map(([key, inner]): [string, DefinitionShape] => {
    const own = declared.keys && Object.hasOwn(declared.keys, key) ? declared.keys[key]! : undefined;
    return [key, !own ? inner : isLeaf(own) ? { declares: "own" } : besideDeclared(inner, own)];
  });
  return { ...fixed, keys: Object.fromEntries(keys) };
};

export const fixedShapeBeside = (type: string, declared: DefinitionShape): DefinitionShape | undefined => {
  const fixed = FIXED_SHAPES.get(type);
  return fixed && besideDeclared(fixed, declared);
};

export const isFixedKeyframe = (type: string, path: Path, key: string): boolean =>
  hasFixedFields(type) && holdsKeyframes(type, path) && isKeyframePosition(key);

export const fixedFieldsAt = (type: string, path: Path): FixedFields | undefined => {
  const kind = FIXED_KINDS.get(type);
  if (!kind) return undefined;
  const entry = entryAt(kind, path);
  if (holdsKeyframes(type, path)) return { names: KEYFRAME_ENDS, entry, takes: isKeyframePosition };
  const names = kind.namesAt(path);
  return {
    names,
    entry,
    takes: (key, holdsScalar = false) => names.includes(key) || (kind.takesName?.(path, holdsScalar) ?? false),
  };
};
