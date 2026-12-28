import { defineDiagnostics } from "../../src/compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unknown-mark": {
    severity: "warning",
    text: "Unknown mark `{{mark}}`. The marks here are {{marks}}.",
  },
  "unclosed-mark": {
    severity: "error",
    text: "The mark on line {{line_first}} is `{ … }` and stays open.",
  },
  "stray-mark": {
    severity: "error",
    text: "Stray mark.",
  },
  "example-mark": {
    severity: "information",
    text: "This mark does nothing.",
    example: "[[show {{name}}]]",
  },
  "noted-mark": {
    severity: "hint",
    text: "This mark repeats.",
    note: "`{{name}}` is written here first.",
  },
  "braced-mark": {
    severity: "error",
    text: "Write `{{{name}}}` for `{{` here, not `{ {{given}} }`.",
  },
});
