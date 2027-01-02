import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "bare-glued-value": {
    severity: "warning",
    text: "This line looks like a `{{keyword}}` set between `..` marks, but it is printed as text because its value has no brackets. If a set was meant, write `.. {{keyword}}({{value}}) | ...`.",
  },
});
