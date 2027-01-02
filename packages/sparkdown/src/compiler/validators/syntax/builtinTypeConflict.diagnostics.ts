import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "constant-named-as-builtin-type": {
    severity: "error",
    text: "Cannot declare `const` named `{{name}}`.\nConflicts with builtin type `{{name}}`.",
  },
  "variable-named-as-builtin-type": {
    severity: "error",
    text: "Cannot declare var named `{{name}}`.\nConflicts with builtin type `{{name}}`.",
  },
  "parameter-named-as-builtin-type": {
    severity: "error",
    text: "Cannot declare param named `{{name}}`.\nConflicts with builtin type `{{name}}`.",
  },
});
