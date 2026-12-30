import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "define-kind": {
    severity: "error",
    text: "`{{kind}}` is not a builtin kind or a type declared with `define {{kind}} { … }`.",
  },
  "self-parented-element": {
    severity: "error",
    text: "`{{keyword}} {{parent}}` is never its own parent. Name another {{keyword}} after `as`, or remove `as {{parent}}`.",
  },
  "unknown-element-parent": {
    severity: "error",
    text: "No {{keyword}} is named `{{parent}}`. The `as` parent of `{{keyword}} NAME as PARENT { … }` is declared as `{{keyword}} PARENT { … }`.",
  },
  "self-parented-define": {
    severity: "error",
    text: "`{{kind}}.{{parent}}` is never its own parent. Remove `as {{parent}}`: `define {{kind}}.{{parent}} { … }` already extends an earlier `{{kind}}.{{parent}}`.",
  },
  "unknown-define-parent": {
    severity: "error",
    text: "No {{kind}} is named `{{parent}}`. The `as` parent of `define {{kind}}.NAME as PARENT { … }` is declared as `define {{kind}}.PARENT { … }`.",
  },
  "define-parent-of-other-kind": {
    severity: "error",
    text: "`{{parent}}` is not a kind of `{{kind}}`. A define's `as` parent is of the kind before its name: `define {{kind}}.NAME as PARENT { … }`.",
  },
});
