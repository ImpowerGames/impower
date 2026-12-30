import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "variable-in-text-effect": {
    severity: "error",
    text: "`{{field}}` in a `texteffect` must be a literal value (variables are not supported).",
  },
  "unknown-text-effect-field": {
    severity: "error",
    text: "`{{field}}` is not a `texteffect` field. A `texteffect` sets `keyframes` and `timing`.",
  },
  "unknown-text-effect-keyframe-field": {
    severity: "error",
    text: "`{{field}}` is not a `texteffect` keyframe property. A keyframe sets `translate`, `rotate`, `scale`, `opacity`, `color`, `offset` and `easing`.",
  },
  "unknown-text-effect-timing-field": {
    severity: "error",
    text: "`{{field}}` is not a `texteffect` timing field. `timing` takes `duration`, `delay`, `easing`, `iterations`, `direction`, `fill` and `stagger_delay`.",
  },
  "invalid-text-effect-translate": {
    severity: "error",
    text: "`translate` takes one or two lengths in `em`, `%` or `px` (e.g. `translate = \"0 -15%\"`).",
  },
  "invalid-text-effect-rotate": {
    severity: "error",
    text: "`rotate` takes an angle in `deg` or `turn` (e.g. `rotate = \"-6deg\"`).",
  },
  "invalid-text-effect-scale": {
    severity: "error",
    text: "`scale` takes one or two plain numbers (e.g. `scale = 1.2` or `scale = \"1.2 0.8\"`).",
  },
  "invalid-text-effect-opacity": {
    severity: "error",
    text: "`opacity` takes a number from 0 to 1 (e.g. `opacity = 0.5`).",
  },
  "invalid-text-effect-color": {
    severity: "error",
    text: "`color` takes a colour as `text-color` does (e.g. `color = \"#ff8000\"` or `color = \"red\"`).",
  },
  "invalid-text-effect-offset": {
    severity: "error",
    text: "`offset` takes a number from 0 to 1.",
  },
  "invalid-text-effect-easing": {
    severity: "error",
    text: "`easing` takes an easing name or function string.",
  },
  "unlisted-text-effect-keyframes": {
    severity: "error",
    text: "`keyframes` must be a block of keyframe entries.",
  },
  "unbraced-text-effect-keyframe": {
    severity: "error",
    text: "Each keyframe entry must be a `{ … }` block.",
  },
  "unbraced-text-effect-timing": {
    severity: "error",
    text: "`timing` must be a `{ … }` block.",
  },
  "invalid-text-effect-duration": {
    severity: "error",
    text: "`{{field}}` takes a non-negative time in seconds or `ms`/`s` (e.g. `{{field}} = 0.06`).",
  },
  "invalid-text-effect-delay": {
    severity: "error",
    text: "`delay` takes a time in seconds or `ms`/`s` (e.g. `delay = 0`).",
  },
  "invalid-text-effect-iterations": {
    severity: "error",
    text: "`iterations` takes a non-negative number or `\"infinite\"`.",
  },
  "invalid-text-effect-direction": {
    severity: "error",
    text: "`direction` takes `\"normal\"`, `\"reverse\"`, `\"alternate\"` or `\"alternate-reverse\"`.",
  },
  "invalid-text-effect-fill": {
    severity: "error",
    text: "`fill` takes `\"none\"`, `\"forwards\"`, `\"backwards\"`, `\"both\"` or `\"auto\"`.",
  },
});
