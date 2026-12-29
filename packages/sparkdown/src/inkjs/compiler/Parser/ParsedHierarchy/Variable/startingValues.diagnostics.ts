import { defineDiagnostics } from "../../../../../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "starting-value-set-later": {
    severity: "error",
    text: "`{{name}}` has no value yet here. Declare `{{name}}` above `{{store}}`.",
  },
  "starting-value-built-later": {
    severity: "error",
    text: "`{{name}}` is set after `{{store}}`, so `{{store}}` cannot start with it.",
  },
  "starting-value-of-itself": {
    severity: "error",
    text: "`{{name}}` cannot start with itself.",
  },
  "starting-value-not-found": {
    severity: "error",
    text: "Cannot find `{{name}}`, so `{{store}}` cannot start with it.",
  },
  "starting-value-not-defined": {
    severity: "error",
    text: "No script defines `{{name}}`, so `{{store}}` cannot start with it.",
  },
  "starting-value-builtin": {
    severity: "error",
    text: "`{{name}}` is built in, so `{{store}}` cannot start with it.",
  },
  "starting-value-place": {
    severity: "error",
    text: "`{{name}}` is a place in the story, not a value, so `{{store}}` cannot start with it.",
  },
  "starting-value-style": {
    severity: "error",
    text: "`{{name}}` is a style, not a value, so `{{store}}` cannot start with it.",
  },
  "starting-value-running": {
    severity: "error",
    text: "`{{name}}` has a value only while the story runs, so `{{store}}` cannot start with it.",
  },
});
