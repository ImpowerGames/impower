import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unread-element-header": {
    severity: "error",
    text: "This {{keyword}} header cannot be read past `{{header}}`. A {{keyword}} header is `{{form}}`, with names that use only A–Z, a–z, 0–9 and `_`, start with a letter or `_` and may hold an `@` between two of those characters; its body goes inside the braces.",
  },
  "unbraced-element-body": {
    severity: "error",
    text: "A {{keyword}} body goes in braces: `{{keyword}} NAME { … }`.",
  },
  "element-brace-on-later-line": {
    severity: "error",
    text: "A {{keyword}}'s `{` goes at the end of its header line: `{{form}}`.",
  },
  "unclosed-element-body": {
    severity: "error",
    text: "This {{keyword}} is missing its closing `}`. Without it, every line up to the next `scene` or `branch`, line that starts with `end`, `else`, `elseif` or `case`, or the end of the file is read as part of this {{keyword}}.",
  },
});
