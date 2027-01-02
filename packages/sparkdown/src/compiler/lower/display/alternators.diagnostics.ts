import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "exit-from-valued-arm": {
    severity: "error",
    text: "`{{keyword}}` cannot leave an arm of an alternator used as a value; write the alternator as a statement.",
  },
  "exit-from-inline-arm": {
    severity: "error",
    text: "`{{keyword}}` cannot leave an arm of an alternator used inside a line; write the alternator as a statement on a line of its own",
  },
  "value-before-arms": {
    severity: "error",
    text: "A `{{alternator}}` takes no value before its first `|`; write its arms as `| ...`.",
  },
});
