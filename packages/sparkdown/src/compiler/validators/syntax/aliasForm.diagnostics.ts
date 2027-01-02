import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unquoted-alias": {
    severity: "error",
    text: "An alias is a quoted name in a list.",
    example: 'aliases = { "STRANGER" }',
  },
  "empty-alias": {
    severity: "error",
    text: "An alias cannot be empty.",
  },
});
