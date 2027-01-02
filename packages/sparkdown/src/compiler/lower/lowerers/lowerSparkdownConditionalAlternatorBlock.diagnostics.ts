import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "line-outside-arms": {
    severity: "error",
    text: "This line is in no arm of the `{{alternator}}`: an arm starts with `|`.",
    example: "| 1 => One.",
  },
  "unnamed-match-option": {
    severity: "error",
    text: "An option of a `match` needs a name: write `| value => ...`, or `| other => ...` for every other value.",
  },
  "alternator-without-options": {
    severity: "error",
    text: "A `{{alternator}}` needs at least one arm, written `| value => ...`.",
  },
  "alternator-without-value": {
    severity: "error",
    text: "A `{{alternator}}` needs a value after the keyword.",
    example: "{{alternator}}(value)",
  },
  "unbracketed-alternator-value": {
    severity: "error",
    text: "On one line, put the value of `{{alternator}}` in brackets: without them it may only be a name, a dotted name or a number.",
    example: "{{alternator}}(value) | ...",
  },
});
