import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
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
