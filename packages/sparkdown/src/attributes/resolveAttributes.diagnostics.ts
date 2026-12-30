import { defineDiagnostics } from "../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "ambiguous-attribute": {
    severity: "warning",
    text: "Attribute \"{{attribute}}\" selects unrelated groups {{groups}}; write {{choices}} explicitly.",
    note: "Source artwork for this selection",
  },
  "unknown-attribute": {
    severity: "warning",
    text: "This image has no attribute \"{{attribute}}\". The attribute is ignored.",
    note: "Source artwork for this selection",
  },
});
