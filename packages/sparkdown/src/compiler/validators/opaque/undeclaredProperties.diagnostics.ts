import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "undeclared-property": {
    severity: "warning",
    text: "Cannot add property `{{property}}` to {{owner}}.",
  },
  "undeclared-property-with-match": {
    severity: "warning",
    text: "Cannot add property `{{property}}` to {{owner}}. You may have meant `{{match}}`.",
  },
  "undeclared-property-with-matches": {
    severity: "warning",
    text: "Cannot add property `{{property}}` to {{owner}}. You may have meant one of {{matches}}.",
  },
  "undeclared-key": {
    severity: "warning",
    text: "Key `{{property}}` not found in table `{{table}}`.",
  },
  "undeclared-key-with-match": {
    severity: "warning",
    text: "Key `{{property}}` not found in table `{{table}}`. You may have meant `{{match}}`.",
  },
  "undeclared-key-with-matches": {
    severity: "warning",
    text: "Key `{{property}}` not found in table `{{table}}`. You may have meant one of {{matches}}.",
  },
});
