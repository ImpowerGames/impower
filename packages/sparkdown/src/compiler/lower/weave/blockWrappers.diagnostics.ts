import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "loop-without-do": {
    severity: "error",
    text: "Expected `do` after the `{{keyword}}` loop's condition. Write `{{keyword}} ... do`, the body, then `end`.",
  },
});
