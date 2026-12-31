import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unreachable-statement": {
    severity: "hint",
    text: "Unreachable statement detected.",
  },
});
