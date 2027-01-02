import { defineDiagnostics } from "../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "ambiguous-attribute": {
    severity: "warning",
    text: "Attribute `{{attribute}}` selects more than one unrelated group. To select only {{groups}}, write {{choices}}.",
    note: "Source artwork for this selection",
  },
  "unknown-attribute": {
    severity: "warning",
    text: "This image has no attribute `{{attribute}}`. The attribute is ignored.",
    note: "Source artwork for this selection",
  },
});
