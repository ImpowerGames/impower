import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "type-in-untyped-definition": {
    severity: "warning",
    text: "A type does nothing in a {{kind}}, because any property can be added to it. Remove `{{type}}`.",
  },
  "repeated-open-type": {
    severity: "warning",
    text: "A `...` above already gives a type to the properties added here, so this one does nothing. Remove `...{{type}}`.",
  },
});
