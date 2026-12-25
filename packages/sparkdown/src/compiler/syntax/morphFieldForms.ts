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

function formIn({ value, block, either }: FieldForms, key: string): FieldForm {
  if (block?.includes(key)) return "block";
  if (either?.includes(key)) return "either";
  return value.includes(key) ? "value" : "unknown";
}

const groupForm = (key: string): FieldForm => (PLACED_FIELDS.has(key) ? "unknown" : "block");

function keyframesForm(inside: readonly string[], key: string): FieldForm {
  if (inside.length === 0) return isKeyframePosition(key) ? "block" : "unknown";
  if (inside.length === 1) return key === "offset" && inside[0] === LIST_ITEM ? "value" : groupForm(key);
  return inside.length === 2 ? formIn(CONTAINER, key) : "unknown";
}

function listEntryForm(entry: FieldForms, inside: readonly string[], key: string): FieldForm {
  return inside.length === 1 && inside[0] === LIST_ITEM ? formIn(entry, key) : "unknown";
}

export function morphFieldForm(path: readonly string[], key: string): FieldForm {
  const [field, ...inside] = path;
  const direct = inside.length === 0;
  switch (field) {
    case undefined:
      return formIn(ROOT, key);
    case "keyframes":
      return keyframesForm(inside, key);
    case "timing":
      return direct ? formIn(TIMING, key) : "unknown";
    case "replay":
      return direct ? formIn(REPLAY, key) : listEntryForm(REPLAY, inside, key);
    case "layers":
      return direct ? "block" : inside.length === 1 ? formIn(LAYER, key) : "unknown";
    case "rest":
      return direct ? groupForm(key) : inside.length === 1 ? formIn(REST_CONTAINER, key) : "unknown";
    case "clips":
      return listEntryForm(CLIP, inside, key);
    case "paints":
      return listEntryForm(PAINT, inside, key);
    default:
      return "unknown";
  }
}
