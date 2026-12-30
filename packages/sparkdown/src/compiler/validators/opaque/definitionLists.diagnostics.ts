import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "list-gap": {
    severity: "warning",
    text: "The numbers of a list must run from 1 without a gap.",
  },
});
