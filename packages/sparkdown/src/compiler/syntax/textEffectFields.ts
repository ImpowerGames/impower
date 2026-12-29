export const TEXT_EFFECT_FIELDS: ReadonlySet<string> = new Set(["keyframes", "timing"]);

export const TEXT_EFFECT_KEYFRAME_FIELDS: ReadonlySet<string> = new Set([
  "translate",
  "rotate",
  "scale",
  "opacity",
  "color",
  "offset",
  "easing",
]);

export const TIMELINE_TIMING_FIELDS: ReadonlySet<string> = new Set([
  "duration",
  "delay",
  "easing",
  "iterations",
  "direction",
  "fill",
  "stagger_delay",
]);
