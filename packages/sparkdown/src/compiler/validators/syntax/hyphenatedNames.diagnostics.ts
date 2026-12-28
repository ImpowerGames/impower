import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "hyphenated-name": {
    severity: "error",
    text: "A name holds letters, digits and underscores, not hyphens: write `_` where this name has `-`.",
  },
});
