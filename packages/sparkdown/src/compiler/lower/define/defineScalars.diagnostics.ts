import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unseparated-fields": {
    severity: "error",
    text: "Put `,` or `;` between fields written on the same line.",
  },
  "unclosed-field-block": {
    severity: "error",
    text: "This block is missing its closing `}`. Without it, every line up to the next `}`, the next `scene` or `branch`, or the end of the file is read as part of this block.",
  },
});
