import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unclosed-handler": {
    severity: "error",
    text: "This handler is missing its closing `}`.",
  },
  "unclosed-handler-block": {
    severity: "error",
    text: "This handler is missing its closing `}`. Without it, the handler runs to the next line that starts with `end`, `else`, `elseif` or `case`, the next `scene` or `branch`, or the end of the file.",
  },
});
