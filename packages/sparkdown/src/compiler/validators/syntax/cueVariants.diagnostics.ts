import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "cue-variant": {
    severity: "warning",
    text: "A variant uses letters, digits and `_`.",
  },
});
