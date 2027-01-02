import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "alternator-without-arms": {
    severity: "error",
    text: "A `{{alternator}}` needs at least one arm, written `| ...`.",
  },
});
