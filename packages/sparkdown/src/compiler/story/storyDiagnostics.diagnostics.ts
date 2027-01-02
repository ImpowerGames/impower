import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "divert-to-builtin-global": {
    severity: "error",
    text: "`{{name}}` is a builtin global, so this divert binds to it and cannot reach a scene, branch, or label named `{{name}}`.",
  },
  "divert-by-builtin-global": {
    severity: "warning",
    text: "`{{name}}` is a builtin global; unless the `{{name}}` this divert reads holds a divert target when it runs, the divert binds to the builtin and cannot reach a scene, branch, or label named `{{name}}`.",
  },
  "error-in-starting-value": {
    severity: "error",
    text: "This starting value raised an error when it ran ({{raised}}).",
  },
  "error-in-statement": {
    severity: "error",
    text: "This statement raised an error when it ran ({{raised}}).",
  },
  "error-on-line": {
    severity: "error",
    text: "This line raised an error when it ran ({{raised}}).",
  },
  "warning-in-starting-value": {
    severity: "warning",
    text: "This starting value raised a warning when it ran ({{raised}}).",
  },
  "warning-in-statement": {
    severity: "warning",
    text: "This statement raised a warning when it ran ({{raised}}).",
  },
  "warning-on-line": {
    severity: "warning",
    text: "This line raised a warning when it ran ({{raised}}).",
  },
  "stopped-compile": {
    severity: "error",
    text: "The compile stopped in this script, so no program was made ({{thrown}}).",
  },
  "stopped-compile-at-statement": {
    severity: "error",
    text: "The compile stopped at this statement, so no program was made ({{thrown}}).",
  },
});
