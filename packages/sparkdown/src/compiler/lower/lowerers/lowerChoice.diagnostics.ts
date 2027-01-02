import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "choice-outside-choose": {
    severity: "error",
    text: "Choice mark (`*` / `+`) must appear inside a `choose ... end` block. Wrap the choices in `choose` or remove the mark.",
  },
  "empty-choice": {
    severity: "warning",
    text: "Choice is completely empty. Interpreting as a default fallback choice. Add a divert arrow to remove this warning: `* ->`.",
  },
  "blank-choice": {
    severity: "warning",
    text: "Blank choice - if you intended a default fallback choice, use the `* ->` syntax.",
  },
});
