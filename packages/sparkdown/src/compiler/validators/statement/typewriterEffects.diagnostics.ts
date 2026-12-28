import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "typewriter-effect": {
    severity: "error",
    text: "No `texteffect` is named `{{name}}`.",
  },
  "unnamed-typewriter-effect": {
    severity: "error",
    text: "`{{property}}` must name a `texteffect`.",
  },
});
