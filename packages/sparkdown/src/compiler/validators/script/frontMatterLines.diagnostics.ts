import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unread-front-matter-line": {
    severity: "error",
    text: "Expected a front matter field, got `{{line}}`. A field is written `keyword: value` from the start of its line, and its keyword has no `{`, `}` or `=`.",
  },
  "equals-in-front-matter-field": {
    severity: "error",
    text: "Expected a front matter field, got `{{line}}`. A field is written `keyword: value` from the start of its line, and its keyword has no `{`, `}` or `=`. Write `{{keyword}}: {{value}}`.",
  },
});
