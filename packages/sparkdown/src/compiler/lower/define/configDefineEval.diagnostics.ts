import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unreadable-property-value": {
    severity: "error",
    text: "Initial value must be a number, string, boolean, or reference.",
  },
  "logic-in-property-string": {
    severity: "error",
    text: "Property strings cannot contain any logic.",
  },
  "logic-in-property-text": {
    severity: "error",
    text: "Property story text cannot contain any logic.",
  },
  "invalid-property-reference": {
    severity: "error",
    text: "Property reference is invalid.",
  },
  "nil-in-definition": {
    severity: "error",
    text: "`nil` does not clear a property here. Leave the property out, so that it has the value it inherits.",
  },
  "nil-in-override": {
    severity: "error",
    text: "`nil` does not clear a property here. Leave the property out, so that it keeps the value it has.",
  },
});
