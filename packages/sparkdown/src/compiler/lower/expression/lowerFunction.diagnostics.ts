import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "statement-in-function-header": {
    severity: "error",
    text: "This statement never runs, because it is read as part of the function's header. Write the header on one line, and the statement on a line below it.",
  },
});
