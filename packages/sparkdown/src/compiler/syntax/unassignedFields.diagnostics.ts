import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "colon-in-field": {
    severity: "error",
    text: "Expected '=' when parsing field, got ':'",
  },
  "ignored-colon-field": {
    severity: "warning",
    text: "Expected '=' when parsing field, got ':'",
  },
});
