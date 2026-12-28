import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "clear-target": {
    severity: "warning",
    text: "`{{layout}}` has no stream to clear.",
  },
});
