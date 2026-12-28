import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "merged-element": {
    severity: "warning",
    text: "A {{kind}} can't be merged. Use `replace {{kind}} {{name}} { … }`.",
  },
  "misread-replace-header": {
    severity: "warning",
    text: "Write `replace {{kind}} {{name}} { … }`.",
  },
  "unnamed-amendment": {
    severity: "warning",
    text: "This `{{mode}}` has no name after `{{kind}}.`: write `{{mode}} {{kind}}.NAME { … }`.",
  },
  "path-in-amend-header": {
    severity: "warning",
    text: "`{{mode}}` takes a whole definition, not a path into one. Write `{{mode}} {{kind}}.{{name}} { {{blocks}} }`.",
  },
  "define-in-amend-header": {
    severity: "warning",
    text: "`{{mode}}` takes the place of `define`. Write `{{mode}} {{target}} { … }`.",
  },
  "unread-amend-header": {
    severity: "warning",
    text: "This `{{mode}}` header cannot be read past `{{header}}`. Write `{{form}}`, with its body inside the braces.",
  },
  "parent-on-whole-kind": {
    severity: "warning",
    text: "A whole kind has no parent. Write `override {{kind}} { … }`.",
  },
  "unbraced-amend-body": {
    severity: "warning",
    text: "The body of this `{{mode}}` goes in braces that open on its header line: `{{form}}`.",
  },
});
