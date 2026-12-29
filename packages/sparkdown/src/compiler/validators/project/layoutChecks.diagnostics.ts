import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "speaker-name": {
    severity: "warning",
    text: "No character is named `{{name}}`.",
  },
  "variant-layouts": {
    severity: "warning",
    text: "`{{variant}}` {{kind}} lines could open {{layouts}}. Limit only one layout's elements to a variant.",
  },
  "kind-prop-place": {
    severity: "warning",
    text: "`#kind` has no effect here. It names the lines that a `content` or a `template` takes.",
    example: "content #kind=dialogue { text }",
  },
  "kind-prop-value": {
    severity: "warning",
    text: "`#kind` has no effect with this value. It takes one kind of line, written as a name.",
    example: "content #kind=action { text }",
  },
});
