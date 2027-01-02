import { defineDiagnostics } from "@impower/sparkdown/src/compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "morph-source-unreadable": {
    severity: "warning",
    text: "It could not be baked ({{failure}}).",
  },
});
