import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "exit-from-valued-arm": {
    severity: "error",
    text: "`{{keyword}}` cannot leave an arm of an alternator used as a value; write the alternator as a statement.",
  },
  "value-before-arms": {
    severity: "error",
    text: "A `{{alternator}}` takes no value before its first `|`; write its arms as `| ...`.",
  },
});
