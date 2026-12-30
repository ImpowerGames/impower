import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unfinished-picture-option": {
    severity: "error",
    text: "Expected a picture option after `{{mark}}`.",
  },
});
