import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unknown-typecheck-mode": {
    severity: "warning",
    text: "Unknown type checking mode {{mode}}; the modes are {{modes}}",
  },
});
