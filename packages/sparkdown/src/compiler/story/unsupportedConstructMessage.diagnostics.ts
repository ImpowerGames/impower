import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unsupported-external": {
    severity: "error",
    text: "`external` functions are not supported: write the function in Sparkdown.",
  },
  "divert-to-function": {
    severity: "error",
    text: "A function can't be diverted to: call `{{name}}` instead, as `& {{name}}()` on a line of its own or `{{{name}}()}` in a line.",
  },
  "divert-to-unnamed-function": {
    severity: "error",
    text: "A function can't be diverted to: call it instead, as `& name()` on a line of its own or `{name()}` in a line.",
  },
  "flow-called-as-statement": {
    severity: "error",
    text: "`{{name}}` is a {{kind}}, not a function: go to it with `{{divert}}` on a line of its own.",
  },
  "flow-called-in-line": {
    severity: "error",
    text: "`{{name}}` is a {{kind}}, not a function, so it gives back no value to show in a line. Go to it with `{{divert}}` on a line of its own.",
  },
  "flow-called-in-handler": {
    severity: "error",
    text: "`{{name}}` is a {{kind}}, not a function, so a handler can't call it.",
  },
  "flow-called-as-value": {
    severity: "error",
    text: "`{{name}}` is a {{kind}}, not a function: it can't be called and gives back no value.",
  },
  "unnamed-flow-call": {
    severity: "error",
    text: "A scene, a branch or a label is not a function: it can't be called and gives back no value.",
  },
  "unsupported-list-type": {
    severity: "error",
    text: "The `LIST` type is not supported: use a table.",
  },
  "clashing-label": {
    severity: "error",
    text: "This label has the same name as a branch or another label here: give one of them another name.",
  },
  "exit-from-choice-body": {
    severity: "error",
    text: "A `break` or `continue` can't stand in a choice's body when the loop offers the choice: the loop has ended by the time the player picks it.",
  },
  "unsupported-statement": {
    severity: "error",
    text: "This statement cannot be compiled as it is written.",
  },
});
