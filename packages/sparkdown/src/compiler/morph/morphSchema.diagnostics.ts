import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "delay-in-speech-morph": {
    severity: "error",
    text: "`{{field}}` does not apply to a speech morph: speech decides when its plays start. Remove it, or use `trigger = \"appear\"`.",
  },
  "delay-in-speech-morph-inherited": {
    severity: "error",
    text: "`{{field}}`, inherited, does not apply to a speech morph: speech decides when its plays start. Remove it, or use `trigger = \"appear\"`.",
  },
  "iterations-in-speech-morph": {
    severity: "error",
    text: "`{{field}}` does not apply to a speech morph: speech decides how many plays there are. Remove it, or use `trigger = \"appear\"`.",
  },
  "iterations-in-speech-morph-inherited": {
    severity: "error",
    text: "`{{field}}`, inherited, does not apply to a speech morph: speech decides how many plays there are. Remove it, or use `trigger = \"appear\"`.",
  },
  "repeat-in-change-morph": {
    severity: "error",
    text: "`{{field}}` does not apply to a change morph: it plays once each time the options change. Remove it, or use `trigger = \"appear\"`.",
  },
  "repeat-in-change-morph-inherited": {
    severity: "error",
    text: "`{{field}}`, inherited, does not apply to a change morph: it plays once each time the options change. Remove it, or use `trigger = \"appear\"`.",
  },
  "direction-in-change-morph": {
    severity: "error",
    text: "`{{field}}` does not apply to a change morph: it always plays from the old drawing to the new one. Remove it, or use `trigger = \"appear\"`.",
  },
  "direction-in-change-morph-inherited": {
    severity: "error",
    text: "`{{field}}`, inherited, does not apply to a change morph: it always plays from the old drawing to the new one. Remove it, or use `trigger = \"appear\"`.",
  },
  "iteration-delay-in-beep-morph": {
    severity: "error",
    text: "`{{field}}` does not apply to a morph with `sync = \"beep\"`: its character's beeps decide when its plays start. Remove it, or use `sync = \"none\"`.",
  },
  "iteration-delay-in-beep-morph-inherited": {
    severity: "error",
    text: "`{{field}}`, inherited, does not apply to a morph with `sync = \"beep\"`: its character's beeps decide when its plays start. Remove it, or use `sync = \"none\"`.",
  },
  "replay-in-change-morph": {
    severity: "error",
    text: "`replay` does not apply to a change morph: it plays once, from the old drawing to the new one. Remove it, or use `trigger = \"appear\"`.",
  },
  "replay-in-change-morph-inherited": {
    severity: "error",
    text: "`replay`, inherited: `replay` does not apply to a change morph: it plays once, from the old drawing to the new one. Remove it, or use `trigger = \"appear\"`.",
  },
  "middle-keyframe-in-change-morph": {
    severity: "error",
    text: "A change morph's keyframes hold only `(from)` and `(to)`.",
  },
  "middle-keyframe-in-change-morph-inherited": {
    severity: "error",
    text: "`keyframes`, inherited: A change morph's keyframes hold only `(from)` and `(to)`.",
  },
  "movement-in-change-morph": {
    severity: "error",
    text: "A change morph's keyframes name states, not movement.",
  },
  "movement-in-change-morph-inherited": {
    severity: "error",
    text: "`keyframes`, inherited: A change morph's keyframes name states, not movement.",
  },
  "keyframe-group-named-offset": {
    severity: "error",
    text: "A keyframe cannot pose a group named `offset`: in a keyframe `offset` is its position, so this pose is lost. Rename the group in the artwork.",
  },
  "keyframe-group-named-offset-inherited": {
    severity: "error",
    text: "`keyframes`, inherited: A keyframe cannot pose a group named `offset`: in a keyframe `offset` is its position, so this pose is lost. Rename the group in the artwork.",
  },
  "bare-state-in-keyframe": {
    severity: "error",
    text: "`{{written}}` is not a pose. Write `{{container}} { state = \"{{state}}\" }`.",
  },
  "bare-state-in-keyframe-inherited": {
    severity: "error",
    text: "`keyframes`, inherited: `{{written}}` is not a pose. Write `{{container}} { state = \"{{state}}\" }`.",
  },
  "bare-item-in-keyframe": {
    severity: "error",
    text: "`{{written}}` is not a pose. Write a group with its state, such as `eyes { state = \"closed\" }`.",
  },
  "bare-item-in-keyframe-inherited": {
    severity: "error",
    text: "`keyframes`, inherited: `{{written}}` is not a pose. Write a group with its state, such as `eyes { state = \"closed\" }`.",
  },
  "unposed-entry-in-keyframe": {
    severity: "error",
    text: "This entry is not a pose. Write a group with its state, such as `eyes { state = \"closed\" }`.",
  },
  "unposed-entry-in-keyframe-inherited": {
    severity: "error",
    text: "`keyframes`, inherited: This entry is not a pose. Write a group with its state, such as `eyes { state = \"closed\" }`.",
  },
  "pose-outside-keyframe": {
    severity: "error",
    text: "`{{key}}` is not a keyframe. Write each keyframe as a position holding its pose, such as `(from) { eyes { state = \"closed\" } }`.",
  },
  "pose-outside-keyframe-inherited": {
    severity: "error",
    text: "`keyframes`, inherited: `{{key}}` is not a keyframe. Write each keyframe as a position holding its pose, such as `(from) { eyes { state = \"closed\" } }`.",
  },
  "offset-in-positioned-keyframe": {
    severity: "error",
    text: "A keyframe written as `({{position}})` takes its offset from that position. Remove `offset`.",
  },
  "too-short-duration": {
    severity: "error",
    text: "`duration` must be at least {{seconds}} (one millisecond).",
  },
  "too-short-duration-inherited": {
    severity: "error",
    text: "`duration`, inherited: `duration` must be at least {{seconds}} (one millisecond).",
  },
  "too-short-duration-text": {
    severity: "error",
    text: "Timing values are numbers of seconds. `duration` must be at least {{seconds}} (one millisecond).",
  },
  "invalid-spread": {
    severity: "error",
    text: "`spread` is a length in `px` or `0`, such as `spread = \"1px\"` or `spread = \"-0.5px\"`.",
  },
  "unknown-easing": {
    severity: "error",
    text: "`\"{{easing}}\"` is not an easing. Use {{easings}}, `\"cubic-bezier(…)\"`, `\"steps(…)\"` or `\"linear(…)\"`.",
  },
  "invalid-cubic-bezier": {
    severity: "error",
    text: "`cubic-bezier()` takes four numbers: `\"cubic-bezier(x1, y1, x2, y2)\"`.",
  },
  "cubic-bezier-x-out-of-range": {
    severity: "error",
    text: "The x values of `cubic-bezier()` (the first and third numbers) must be between 0 and 1.",
  },
  "invalid-steps": {
    severity: "error",
    text: "`steps()` takes a whole number of steps of at least 1 and an optional position: `\"steps(3)\"` or `\"steps(3, jump-start)\"`.",
  },
  "unknown-step-position": {
    severity: "error",
    text: "`{{position}}` is not a step position. Use {{positions}}.",
  },
  "too-few-steps": {
    severity: "error",
    text: "`steps()` with `jump-none` needs at least 2 steps.",
  },
  "invalid-linear-easing": {
    severity: "error",
    text: "`linear()` takes at least two stops, each a number optionally followed by one or two percentages: `\"linear(0, 0.5 25%, 1)\"`.",
  },
  "unknown-easing-function": {
    severity: "error",
    text: "`{{function}}()` is not an easing function. Use `cubic-bezier()`, `steps()` or `linear()`.",
  },
});
