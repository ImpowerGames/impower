import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "kind-prop-place": {
    severity: "warning",
    text: "`#kind` has no effect here. It names the lines that a `content` or a `template` takes.",
    example: "content #kind=dialogue { text }",
  },
  "kind-prop-cast": {
    severity: "warning",
    text: "`#kind` has no effect on this `template`. A `cast` makes one entry for each character, so `#kind` only names the lines of a `content` inside the `template`, and this one holds none without a `#kind` of its own.",
    example: "template { content #kind=dialogue { text } }",
  },
  "kind-prop-value": {
    severity: "warning",
    text: "`#kind` has no effect with this value. It takes one kind of line, written as a name.",
    example: "content #kind=action { text }",
  },
});
