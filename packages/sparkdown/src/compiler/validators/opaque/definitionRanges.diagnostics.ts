import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "out-of-range": {
    severity: "warning",
    text: "`{{property}}` is {{value}}, outside its range of {{value_min}} to {{value_max}}.",
  },
});
