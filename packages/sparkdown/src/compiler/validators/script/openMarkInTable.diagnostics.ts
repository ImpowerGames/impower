import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "open-mark-in-table": {
    severity: "warning",
    text: "`...` opens a block, not a table. To let any property be added to `{{name}}`, write `{{block}}` without the `=`.",
  },
  "open-mark-in-table-item": {
    severity: "warning",
    text: "`...` opens a block, not a table. To let any property be added to an item of `{{name}}`, write `{{block}}` without the `=`.",
  },
});
