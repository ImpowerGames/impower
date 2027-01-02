import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "builtin-type-call": {
    severity: "error",
    text: "`{{name}}` is a builtin type, so it cannot be called.",
  },
});
