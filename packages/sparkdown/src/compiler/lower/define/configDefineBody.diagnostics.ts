import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "stored-config-field": {
    severity: "error",
    text: "A {{kind}} has no stored properties, so its fields cannot be marked `{{modifier}}`.",
  },
  "stored-animation-field": {
    severity: "error",
    text: "An animation has no stored properties, so its fields cannot be marked `{{modifier}}`.",
  },
  "computed-config-key": {
    severity: "error",
    text: "A key here is read as written, so a computed `[…]` key cannot be read.",
  },
  "method-in-config-define": {
    severity: "error",
    text: "A {{kind}} has no methods, so `{{method}}` cannot be declared in it.",
  },
  "method-in-animation": {
    severity: "error",
    text: "An animation has no methods, so `{{method}}` cannot be declared in it.",
  },
  "unnamed-method-in-config-define": {
    severity: "error",
    text: "A {{kind}} has no methods, so `this method` cannot be declared in it.",
  },
  "unnamed-method-in-animation": {
    severity: "error",
    text: "An animation has no methods, so `this method` cannot be declared in it.",
  },
});
