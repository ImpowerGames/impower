import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "cue-variant": {
    severity: "warning",
    text: "A variant uses letters, digits and `_`.",
  },
  "variant-named-none": {
    severity: "warning",
    text: "`@variant(none)` tests for a line with no variant, so a style cannot test for a `[none]` line. Use another word.",
  },
});
