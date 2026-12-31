import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unread-luau-file": {
    severity: "error",
    text: "`{{file}}` is not read. Rename it to `{{file_renamed}}`.",
  },
  "unknown-run-name": {
    severity: "error",
    text: "Could not find a module file named '{{name}}' in the project.",
  },
  "unknown-run-name-with-matches": {
    severity: "error",
    text: "Could not find a module file named '{{name}}' in the project. Did you mean {{matches}}?",
  },
  "unknown-run-path": {
    severity: "error",
    text: "Could not find '{{path}}' for 'run' statement.",
  },
  "unknown-run-path-with-matches": {
    severity: "error",
    text: "Could not find '{{path}}' for 'run' statement. Did you mean {{matches}}?",
  },
  "ambiguous-run-name": {
    severity: "error",
    text: "More than one module file in the project is named '{{name}}': {{paths}} and '{{path_last}}'. Quote the path of the one to run.",
  },
  "run-cycle": {
    severity: "error",
    text: "'run' cycle detected: {{cycle}}",
  },
});
