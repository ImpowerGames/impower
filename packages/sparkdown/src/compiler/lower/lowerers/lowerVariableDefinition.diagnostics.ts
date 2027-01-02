import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "several-names-in-const": {
    severity: "error",
    text: "A `const` takes one name and one value.",
  },
});
