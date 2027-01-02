import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "equals-in-morph-clause": {
    severity: "error",
    text: "Write the morph's name right after `morph`, with no `=`.",
    example: "morph talk_gritted",
  },
  "unnamed-morph-clause": {
    severity: "error",
    text: "`morph` needs the name of a speech morph, or `none` to play none.",
    example: "morph talk",
  },
});
