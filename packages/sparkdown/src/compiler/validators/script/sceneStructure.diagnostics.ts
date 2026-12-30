import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unclosed-scene": {
    severity: "error",
    text: "Scene is missing its closing `end` keyword. Every `scene` block must be terminated by an explicit `end` at the same indentation as the `scene` keyword.",
  },
  "unclosed-branch": {
    severity: "error",
    text: "Branch is missing its closing `end` keyword. Every `branch` block must be terminated by an explicit `end` at the same indentation as the `branch` keyword.",
  },
  "branch-outside-scene": {
    severity: "error",
    text: "Branches are only allowed inside a `scene` block. Move this branch inside an enclosing `scene ... end`, or change it to a scene.",
  },
});
