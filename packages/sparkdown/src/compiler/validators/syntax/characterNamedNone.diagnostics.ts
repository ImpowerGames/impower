import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "character-named-none": {
    severity: "warning",
    text: "`@speaker(none)` tests for a line with no speaker, so a style cannot test for a character defined as `none`. Give this character another name.",
  },
});
