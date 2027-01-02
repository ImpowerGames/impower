import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "invalid-define-name": {
    severity: "error",
    text: "`{{name}}` cannot be a define name. Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters.",
    example: "mia@night",
  },
  "unnamed-define": {
    severity: "error",
    text: "This define has no name: `define KIND.NAME [as PARENT] { … }`.",
  },
  "element-in-define": {
    severity: "error",
    text: "A {{element}} is declared with its own keyword: `{{element}} NAME { … }`.",
  },
  "invalid-define-parent": {
    severity: "error",
    text: "`{{parent}}` cannot be an `as` parent. Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters.",
    example: "mia@night",
  },
  "unread-define-header": {
    severity: "error",
    text: "This define header cannot be read past `{{header}}`. A define header is `define KIND.NAME [as PARENT] {` or `define NAME {`, and its body goes inside the braces. Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters.",
    example: "mia@night",
  },
  "define-brace-on-later-line": {
    severity: "error",
    text: "A define's `{` goes at the end of its header line: `define KIND.NAME [as PARENT] {`.",
  },
  "unbraced-define-body": {
    severity: "error",
    text: "A define's body goes in braces: `define KIND.NAME [as PARENT] { … }`.",
  },
  "missing-kind-before-parent": {
    severity: "error",
    text: "A define with an `as` parent names its kind before its name: `define KIND.NAME [as PARENT] { … }`.",
  },
  "unclosed-define": {
    severity: "error",
    text: "This define is missing its closing `}`: `define KIND.NAME [as PARENT] { … }`. Without it, every line up to the next `scene` or `branch`, or the end of the file, is read as part of this define.",
  },
  "builtin-type-name": {
    severity: "warning",
    text: "`{{name}}` is a reserved builtin type/namespace. The bare name now refers to this variable, which will break `{{name}}.<member>` access — rename this variable.",
  },
  "shadowed-define-type": {
    severity: "warning",
    text: "`{{name}}` shadows the define type of the same name. The bare name now refers to this variable — reference the define as `{{name}}.<member>` or rename this variable.",
  },
  "declaration-inside-body": {
    severity: "error",
    text: "`{{declaration}}` is a top-level declaration and cannot be written inside a {{body}}.",
  },
  "declaration-inside-block": {
    severity: "error",
    text: "`{{declaration}}` is a top-level declaration and cannot be written inside a `{{block}}` block.",
  },
  "declaration-inside-if-block": {
    severity: "error",
    text: "`{{declaration}}` is a top-level declaration and cannot be written inside an `{{block}}` block.",
  },
  "declaration-inside-loop": {
    severity: "error",
    text: "`{{declaration}}` is a top-level declaration and cannot be written inside a `{{loop}}` loop.",
  },
});
