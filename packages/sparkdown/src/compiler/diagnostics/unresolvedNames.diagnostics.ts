import { defineDiagnostics } from "./defineDiagnostics.ts";

export default defineDiagnostics({
  "unresolved-variable": {
    severity: "warning",
    text: "Cannot find variable named `{{name}}`.",
  },
  "unresolved-path": {
    severity: "warning",
    text: "Cannot find item or path named `{{path}}`.",
  },
  "unresolved-path-with-match": {
    severity: "warning",
    text: "Cannot find item or path named `{{path}}`. You may have meant `{{match}}`.",
  },
  "unresolved-path-with-matches": {
    severity: "warning",
    text: "Cannot find item or path named `{{path}}`. You may have meant one of {{matches}}.",
  },
  "refused-path": {
    severity: "error",
    text: "Cannot find item or path named `{{path}}`.",
  },
  "refused-path-with-match": {
    severity: "error",
    text: "Cannot find item or path named `{{path}}`. You may have meant `{{match}}`.",
  },
  "refused-path-with-matches": {
    severity: "error",
    text: "Cannot find item or path named `{{path}}`. You may have meant one of {{matches}}.",
  },
});
