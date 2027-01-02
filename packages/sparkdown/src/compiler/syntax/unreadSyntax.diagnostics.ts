import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "invalid-syntax": {
    severity: "error",
    text: "Invalid syntax.",
  },
});
