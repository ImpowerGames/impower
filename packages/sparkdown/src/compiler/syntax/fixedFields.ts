import { LIST_ITEM } from "./defineSyntax";
import { isKeyframePosition } from "./keyframePositions";
import { morphFieldNames, morphFieldPlaces, takesMorphName } from "./morphFieldForms";
import { TEXT_EFFECT_FIELDS, TEXT_EFFECT_KEYFRAME_FIELDS, TIMELINE_TIMING_FIELDS } from "./textEffectFields";

export const FRAMING_FIELDS: ReadonlySet<string> = new Set(["x", "y", "zoom"]);

export const AUTHORED_NAME = "…";

const KEYFRAME_ENDS: readonly string[] = ["from", "to"];

type Path = readonly string[];

interface FixedKind {
  namesAt(path: Path): readonly string[];
  places: readonly Path[];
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
  ["morph", { namesAt: morphFieldNames, places: morphFieldPlaces(AUTHORED_NAME), takesName: takesMorphName }],
  [
    "texteffect",
    kindOfFields([
      [[], TEXT_EFFECT_FIELDS],
      [["timing"], TIMELINE_TIMING_FIELDS],
      [["keyframes", LIST_ITEM], TEXT_EFFECT_KEYFRAME_FIELDS],
    ]),
  ],
]);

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

const isKeyframes = (path: Path): boolean => path.length === 1 && path[0] === "keyframes";

export const isFixedKeyframe = (type: string, path: Path, key: string): boolean =>
  hasFixedFields(type) && isKeyframes(path) && isKeyframePosition(key);

export const fixedFieldsAt = (type: string, path: Path): FixedFields | undefined => {
  const kind = FIXED_KINDS.get(type);
  if (!kind) return undefined;
  const entry = entryAt(kind, path);
  if (entry === LIST_ITEM && isKeyframes(path)) return { names: KEYFRAME_ENDS, entry, takes: isKeyframePosition };
  const names = kind.namesAt(path);
  return {
    names,
    entry,
    takes: (key, holdsScalar = false) => names.includes(key) || (kind.takesName?.(path, holdsScalar) ?? false),
  };
};
