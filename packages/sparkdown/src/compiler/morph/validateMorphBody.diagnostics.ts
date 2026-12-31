import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "invalid-layers": {
    severity: "error",
    text: "`layers` holds labels, each with its own {{fields}}: `layers { creases { fallback = \"scale\" } }`.",
  },
  "bare-value-in-layers": {
    severity: "error",
    text: "`{{label}}` in `layers { … }` is a label: write `{{container}} { … }` with its {{fields}} inside.",
  },
  "invalid-timing": {
    severity: "error",
    text: "`timing` is a block of fields: `timing { duration = 0.25 }`.",
  },
  "decreasing-keyframe-offset": {
    severity: "error",
    text: "Keyframe offsets must not decrease: {{offset}} comes after {{offset_before}}.",
  },
  "empty-pose-container": {
    severity: "error",
    text: "`{{container}} { … }` poses nothing: add `state = …` or a layer property such as `translate = \"0 8px\"`.",
  },
  "pose-field-outside-container": {
    severity: "error",
    text: "`{{field}}` belongs in a container naming the group or layer it poses: `eyes { {{field}} = … }`.",
  },
  "bare-value-in-keyframe": {
    severity: "error",
    text: "`{{container}} = …` is not a pose. Write `{{container}} { … }` with `state = …` or a layer property inside.",
  },
  "unpositioned-keyframe": {
    severity: "error",
    text: "Write each keyframe as a position (`(from) { … }`, `(50%) { … }`, `(to) { … }`) or as a `{ … }` entry with an `offset`.",
  },
  "invalid-keyframes": {
    severity: "error",
    text: "`keyframes` is a list of poses: `keyframes { … }` holding positions (`(from) { … }`, `(50%) { … }`, `(to) { … }`) or `{ … }` entries.",
  },
  "invalid-keyframe": {
    severity: "error",
    text: "A keyframe is a pose, not a single value: write containers such as `eyes { state = \"closed\" }` inside the keyframe.",
  },
  "empty-keyframe": {
    severity: "error",
    text: "This keyframe poses nothing: add a container such as `eyes { state = … }`.",
  },
  "invalid-clips": {
    severity: "error",
    text: "`clips` is a list: each `{ … }` entry has `between { … }` and `targets { … }` label lists.",
  },
  "invalid-clip": {
    severity: "error",
    text: "A clip entry is a `{ … }` entry with `between { … }` and `targets { … }` label lists.",
  },
  "clip-without-labels": {
    severity: "error",
    text: "This clip entry needs `{{field}} { … }` with at least one layer label.",
  },
  "invalid-clip-labels": {
    severity: "error",
    text: "`{{field}}` is a list of layer labels: `{{field}} { \"eyelash_left\" }`.",
  },
  "invalid-clip-label": {
    severity: "error",
    text: "A clip list item is a layer label, such as `\"eyelash_left\"`.",
  },
  "clip-of-own-edge": {
    severity: "error",
    text: "`{{label}}` forms this aperture, so the aperture cannot also clip it. Remove it from `targets` or from `between`.",
  },
  "invalid-paints": {
    severity: "error",
    text: "`paints` is a list of `{ … }` entries. A `paints` entry is a `{ … }` entry with `targets { … }`, a `state` and at least one of `fill`, `stroke` and `opacity`: `{ targets { \"eyelash_left\" }, state = \"eyes.closed\", fill = \"#c9c9c9\" }`.",
  },
  "invalid-paint": {
    severity: "error",
    text: "A `paints` entry is a `{ … }` entry with `targets { … }`, a `state` and at least one of `fill`, `stroke` and `opacity`: `{ targets { \"eyelash_left\" }, state = \"eyes.closed\", fill = \"#c9c9c9\" }`.",
  },
  "paint-without-targets": {
    severity: "error",
    text: "This `paints` entry needs `targets { … }` with at least one layer label.",
  },
  "invalid-paint-target": {
    severity: "error",
    text: "A `targets` item is a layer label, such as `\"eyelash_left\"`.",
  },
});
