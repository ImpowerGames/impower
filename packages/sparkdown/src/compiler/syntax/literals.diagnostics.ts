import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unsupported-integer": {
    severity: "error",
    text: "Luau 64-bit integer literals are not supported in Sparkdown.",
  },
});
