import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unchanged-state-in-change-morph": {
    severity: "error",
    text: "`{{group}}` is `\"{{state}}\"` in both `(from)` and `(to)`, so this names no change.",
  },
  "unchanged-state-in-change-morph-inherited": {
    severity: "error",
    text: "`keyframes`, inherited: `{{group}}` is `\"{{state}}\"` in both `(from)` and `(to)`, so this names no change.",
  },
  "missing-first-state": {
    severity: "error",
    text: "`{{group}}` takes a `state` in a later keyframe but not in the first one. Each group a morph drives starts from the state written in its first keyframe: add `{{container}} { state = … }` to the first keyframe.",
  },
  "too-few-keyframes": {
    severity: "error",
    text: "A morph needs at least two keyframes to move between.",
  },
  "too-few-keyframes-inherited": {
    severity: "error",
    text: "`keyframes`, inherited: A morph needs at least two keyframes to move between.",
  },
  "morph-without-method": {
    severity: "error",
    text: "`method` is required when `blend = \"morph\"`. Choose {{methods}}.",
  },
  "layer-without-method": {
    severity: "error",
    text: "`{{label}}` morphs, so it needs a `method`. Choose {{methods}}.",
  },
  "unpaired-iteration-delay": {
    severity: "error",
    text: "`{{field}}` needs `{{field_missing}}`: the quiet time between plays is drawn between the two.",
  },
  "reversed-iteration-delay": {
    severity: "error",
    text: "`iteration_delay_max` ({{delay_max}}) must be at least `iteration_delay_min` ({{delay_min}}).",
  },
  "sync-outside-speech-morph": {
    severity: "error",
    text: "`sync` applies only to a speech morph, and this morph is not one. Remove it, or use `trigger = \"speech\"`.",
  },
  "sync-outside-speech-morph-inherited": {
    severity: "error",
    text: "`sync`, inherited, applies only to a speech morph, and this morph is not one. Remove it, or use `trigger = \"speech\"`.",
  },
  "replay-block-without-chance": {
    severity: "error",
    text: "This `replay` block needs a `chance`: how likely each replay is, such as `chance = \"50%\"`.",
  },
  "replay-block-without-chance-inherited": {
    severity: "error",
    text: "`replay`, inherited: This `replay` block needs a `chance`: how likely each replay is, such as `chance = \"50%\"`.",
  },
  "replay-entry-without-chance": {
    severity: "error",
    text: "This `replay` entry needs a `chance`: how likely each replay is, such as `chance = \"50%\"`.",
  },
  "replay-entry-without-chance-inherited": {
    severity: "error",
    text: "`replay`, inherited: This `replay` entry needs a `chance`: how likely each replay is, such as `chance = \"50%\"`.",
  },
  "replay-within-one-step": {
    severity: "warning",
    text: "Under `easing = \"{{easing}}\"` this play reaches `to` at the same moment as `from`, so the stretch between them takes no time and the play never replays. Move `from` and `to` onto different steps.",
  },
  "replay-within-one-step-inherited": {
    severity: "warning",
    text: "`replay`, inherited: Under `easing = \"{{easing}}\"` this play reaches `to` at the same moment as `from`, so the stretch between them takes no time and the play never replays. Move `from` and `to` onto different steps.",
  },
  "invalid-default-mark": {
    severity: "error",
    text: "`{{value}}` is not a `default`. Use `true` or `false`.",
  },
  "default-outside-speech-morph": {
    severity: "error",
    text: "`default` marks the speech morph a directive plays when its `morph` clause picks none, and this morph is not a speech morph. Remove it, or add `trigger = \"speech\"` to its `timing`.",
  },
});
