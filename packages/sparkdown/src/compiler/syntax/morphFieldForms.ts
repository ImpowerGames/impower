import { LIST_ITEM } from "./defineSyntax";
import { isKeyframePosition } from "./keyframePositions";
import { MORPH_CLIP_LIST_FIELDS, MORPH_CONDITION_FIELDS, MORPH_LAYER_FIELDS } from "./morphPoseStates";
import type { FieldForm } from "./unassignedFields";

export const MORPH_ROOT_FIELDS = [
  "blend",
  "method",
  "fallback",
  "depth",
  "spread",
  "layers",
  "keyframes",
  "timing",
  "replay",
  "clips",
  "paints",
  "when",
  "unless",
  "rest",
  "default",
] as const;

export const MORPH_POLICY_FIELDS = ["blend", "method", "fallback", "depth", "spread"] as const;

export const MORPH_TIMING_FIELDS = [
  "trigger",
  "sync",
  "duration",
  "delay",
  "easing",
  "frame_rate",
  "iterations",
  "direction",
  "iteration_delay_min",
  "iteration_delay_max",
] as const;

export const MORPH_REPLAY_FIELDS = ["from", "to", "chance", "count", "delay_min", "delay_max"] as const;

export const MORPH_LAYER_PROPERTIES = [
  "translate",
  "rotate",
  "scale",
  "transform",
  "transform_origin",
  "opacity",
] as const;

export const MORPH_CONTAINER_FIELDS = [
  "state",
  ...MORPH_LAYER_PROPERTIES,
] as const;

export const MORPH_CLIP_FIELDS = [...MORPH_CLIP_LIST_FIELDS, "spread"] as const;

export const MORPH_PAINT_FIELDS = ["targets", "state", "when", "fill", "stroke", "opacity", "span"] as const;

const PLACED_FIELDS: ReadonlySet<string> = new Set([
  ...MORPH_ROOT_FIELDS.filter((field) => field !== "default"),
  ...MORPH_TIMING_FIELDS,
  ...MORPH_REPLAY_FIELDS,
  ...MORPH_LAYER_FIELDS,
  ...MORPH_CONTAINER_FIELDS,
  ...MORPH_CLIP_FIELDS,
  ...MORPH_PAINT_FIELDS,
  "offset",
]);

interface FieldForms {
  value: readonly string[];
  block?: readonly string[];
  either?: readonly string[];
}

const ROOT: FieldForms = {
  value: MORPH_ROOT_FIELDS,
  block: ["layers", "keyframes", "timing", "replay", "clips", "paints", "rest"],
  either: MORPH_CONDITION_FIELDS,
};
const TIMING: FieldForms = { value: MORPH_TIMING_FIELDS };
const REPLAY: FieldForms = { value: MORPH_REPLAY_FIELDS };
const LAYER: FieldForms = { value: MORPH_POLICY_FIELDS, either: MORPH_LAYER_FIELDS };
const CLIP: FieldForms = { value: MORPH_CLIP_FIELDS, block: MORPH_CLIP_LIST_FIELDS };
const PAINT: FieldForms = { value: MORPH_PAINT_FIELDS, block: ["targets"] };
const CONTAINER: FieldForms = { value: MORPH_CONTAINER_FIELDS };
const REST_CONTAINER: FieldForms = { value: ["state"] };
const KEYFRAME_ENTRY: FieldForms = { value: ["offset"] };

function formIn({ value, block, either }: FieldForms, key: string): FieldForm {
  if (block?.includes(key)) return "block";
  if (either?.includes(key)) return "either";
  return value.includes(key) ? "value" : "unknown";
}

const groupForm = (key: string): FieldForm => (PLACED_FIELDS.has(key) ? "unknown" : "block");

const isListEntry = (inside: readonly string[]): boolean => inside.length === 1 && inside[0] === LIST_ITEM;

function fieldsAt([field, ...inside]: readonly string[]): FieldForms | null {
  const direct = inside.length === 0;
  switch (field) {
    case undefined:
      return ROOT;
    case "keyframes":
      return isListEntry(inside) ? KEYFRAME_ENTRY : inside.length === 2 ? CONTAINER : null;
    case "timing":
      return direct ? TIMING : null;
    case "replay":
      return direct || isListEntry(inside) ? REPLAY : null;
    case "layers":
      return inside.length === 1 ? LAYER : null;
    case "rest":
      return inside.length === 1 ? REST_CONTAINER : null;
    case "clips":
      return isListEntry(inside) ? CLIP : null;
    case "paints":
      return isListEntry(inside) ? PAINT : null;
    default:
      return null;
  }
}

function namedBlockForm([field, ...inside]: readonly string[], key: string): FieldForm {
  const direct = inside.length === 0;
  if (field === "layers" && direct) return "block";
  if (field === "rest" && direct) return groupForm(key);
  if (field !== "keyframes" || inside.length > 1) return "unknown";
  if (direct) return isKeyframePosition(key) ? "block" : "unknown";
  return groupForm(key);
}

function knownFieldForm(path: readonly string[], key: string): FieldForm {
  const fields = fieldsAt(path);
  return fields ? formIn(fields, key) : "unknown";
}

export const isMorphField = (path: readonly string[], key: string): boolean => knownFieldForm(path, key) !== "unknown";

const isWhole = (path: readonly string[], field: string): boolean => path.length === 1 && path[0] === field;

export function morphFieldNames(path: readonly string[]): readonly string[] {
  const fields = fieldsAt(path);
  return fields ? [...new Set([...fields.value, ...(fields.either ?? [])])] : [];
}

const placesIn = (blocks: readonly (readonly string[])[]): readonly (readonly string[])[] =>
  blocks.flatMap((block) => morphFieldNames(block).map((name) => [...block, name]));

export const MORPH_LISTED_PLACES = placesIn([["replay", LIST_ITEM]]);

export const morphFieldPlaces = (authored: string): readonly (readonly string[])[] =>
  placesIn([
    [],
    ["timing"],
    ["replay"],
    ["clips", LIST_ITEM],
    ["paints", LIST_ITEM],
    ["keyframes", LIST_ITEM],
    ["keyframes", LIST_ITEM, authored],
    ["layers", authored],
    ["rest", authored],
  ]);

export function takesMorphName(path: readonly string[], holdsScalar: boolean): boolean {
  const holdsNamedBlocks = isWhole(path, "layers") || isWhole(path, "rest") || (path[0] === "keyframes" && isListEntry(path.slice(1)));
  return holdsNamedBlocks && !holdsScalar;
}

export function morphFieldForm(path: readonly string[], key: string): FieldForm {
  const form = knownFieldForm(path, key);
  return form === "unknown" ? namedBlockForm(path, key) : form;
}
