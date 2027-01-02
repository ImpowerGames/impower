import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "repeated-parameter": {
    severity: "error",
    text: "Multiple arguments with the same name: `{{name}}`.",
  },
});
