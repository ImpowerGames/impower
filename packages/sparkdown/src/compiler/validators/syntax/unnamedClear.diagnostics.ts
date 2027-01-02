import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unnamed-clear": {
    severity: "warning",
    text: "Incomplete `clear`: name the layout to clear.",
    example: "[[clear textstream]]",
  },
});
