import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "empty-divert": {
    severity: "warning",
    text: "Empty diverts (`->`) are only valid on choices.",
    example: "* ->",
  },
});
