import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "write-outside-layout": {
    severity: "warning",
    text: "This writes to `{{target}}`, which the `{{layout}}` layout does not hold, so it is written off screen. Escape with `\\(` for literal parentheses, or add `{{target}}` to the `{{layout}}` layout.",
  },
  "unknown-write-target": {
    severity: "warning",
    text: "No layout element is named `{{target}}`, so this is read as a bare parenthetical. Name a layout element after it.",
    example: "{{target}} { text }",
  },
  "kind-as-write-target": {
    severity: "warning",
    text: "No layout element is named `{{target}}`, so this is read as a bare parenthetical. Give it a layout element.",
    example: "content #kind={{target}} { text }",
  },
  "unknown-write-target-with-match": {
    severity: "warning",
    text: "No layout element is named `{{target}}`, so this is read as a bare parenthetical. You may have meant `{{match}}`.",
  },
  "class-as-write-target": {
    severity: "warning",
    text: "No layout element is named `{{target}}`, so this is read as a bare parenthetical. `{{element}}` makes an element of class `{{target}}`, not one named `{{target}}`; name it `{{target}} { text }` to write to it.",
  },
  "kind-class-as-write-target": {
    severity: "warning",
    text: "No layout element is named `{{target}}`, so this is read as a bare parenthetical. `{{element}}` makes an element of class `{{target}}`, not one named `{{target}}`; write `content #kind={{target}} { text }` to write to it.",
  },
  "path-as-write-target": {
    severity: "warning",
    text: "No layout element is named `{{target}}`, so this is read as a bare parenthetical. A write target is one element name, not a path; write to `{{element}}`.",
  },
  "unknown-line-target-with-match": {
    severity: "warning",
    text: "No layout element is named `{{target}}`, so this line draws nothing. You may have meant `{{match}}`.",
  },
  "class-as-line-target": {
    severity: "warning",
    text: "No layout element is named `{{target}}`, so this line draws nothing. `{{element}}` makes an element of class `{{target}}`, not one named `{{target}}`; name it `{{target}} { text }` to write to it.",
  },
  "kind-class-as-line-target": {
    severity: "warning",
    text: "No layout element is named `{{target}}`, so this line draws nothing. `{{element}}` makes an element of class `{{target}}`, not one named `{{target}}`; write `content #kind={{target}} { text }` to write to it.",
  },
  "path-as-line-target": {
    severity: "warning",
    text: "No layout element is named `{{target}}`, so this line draws nothing. A write target is one element name, not a path; write to `{{element}}`.",
  },
  "empty-write": {
    severity: "warning",
    text: "`(write {{target}})` has no text to write. Use `(erase {{target}})` to empty `{{target}}`, or add text after `{{target}}`.",
  },
  "text-after-erase": {
    severity: "warning",
    text: "`(erase {{target}})` takes no text after `{{target}}`, so this stays text. Remove the extra text to erase `{{target}}`, or use `(write {{target}} ...)` to write to it.",
  },
  "undeclared-line-target": {
    severity: "warning",
    text: "No layout shows `@{{target}}:` lines, so this line draws nothing. Declare a layout for them.",
    example: "layout {{target}} { content { text } }",
  },
});
