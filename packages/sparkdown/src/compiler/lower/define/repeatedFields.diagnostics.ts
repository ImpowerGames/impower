import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "repeated-field-block": {
    severity: "error",
    text: "`{{field}}` is already written in this block. Write all of its fields in one `{{field}}` block.",
  },
  "repeated-field": {
    severity: "error",
    text: "`{{field}}` is already written in this block. Write it once.",
  },
});
