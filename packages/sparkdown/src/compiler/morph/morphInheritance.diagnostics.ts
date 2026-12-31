import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "morph-value-unset-at-start": {
    severity: "error",
    text: "A morph needs `{{field}}` before the game starts, and `{{name}}` has no value until then. Give `{{name}}` a string, number or boolean as its initial value, or write the value here.",
  },
  "morph-expression-unset-at-start": {
    severity: "error",
    text: "A morph needs `{{field}}` before the game starts, and `{{name}}` has no value until then. Write the value here, or write the name of a variable whose initial value is a string, number or boolean.",
  },
});
