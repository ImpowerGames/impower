import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "named-option-without-text": {
    severity: "error",
    text: "`label {{name}}` names this option, and the option has no text. Write the option's text on the next line.",
  },
});
