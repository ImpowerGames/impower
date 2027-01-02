import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "shorthand-without-function": {
    severity: "error",
    text: "Expected a function name — `{{shorthand}}` is the function-call shorthand (`{{shorthand_name}}` or `{{shorthand_call}}`). For a literal brace, write `\\{`.",
  },
});
