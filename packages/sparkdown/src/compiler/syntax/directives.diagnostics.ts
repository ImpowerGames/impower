import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "transition-in-with-clause": {
    severity: "error",
    text: "`{{name}}` is a transition: write `{{word}} {{name}}`.",
  },
  "animation-in-using-clause": {
    severity: "error",
    text: "`{{name}}` is an animation: write `{{word}} {{name}}`.",
  },
  "clear-animation": {
    severity: "error",
    text: "`{{name}}` is an animation, and `clear` plays no animation: remove `with {{name}}`.",
  },
  "second-transition": {
    severity: "error",
    text: "`{{name}}` is a transition, and this line already has `{{using}}`: keep one transition, after `using`.",
  },
  "transition-on-clear": {
    severity: "error",
    text: "`{{name}}` is a transition, and `clear` plays no animation: remove `with {{name}}`.",
  },
  "refused-transition": {
    severity: "error",
    text: "`{{name}}` is a transition, and this line takes none: name an animation after `with`.",
  },
  "using-line": {
    severity: "error",
    text: "A `{{control}}` line names its transition with `using`: write `using {{transition}}`.",
  },
  "using-line-form": {
    severity: "error",
    text: "A `{{control}}` line names its transition with `using`.",
    example: "[[{{line}} using fade]]",
  },
  "morph-clause-unknown": {
    severity: "error",
    text: "No morph named `{{name}}`. A `morph` clause names a speech morph, or `none` to play none.",
  },
});
