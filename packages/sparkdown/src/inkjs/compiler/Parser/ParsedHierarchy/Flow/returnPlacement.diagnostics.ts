import { defineDiagnostics } from "../../../../../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "return-at-file-scope": {
    severity: "error",
    text: "Return statements can only be used inside a function body — found one at file scope.",
  },
  "return-in-scene": {
    severity: "error",
    text: "Return statements can only be used inside a function body — found one in scene '{{name}}'.",
  },
  "return-in-branch": {
    severity: "error",
    text: "Return statements can only be used inside a function body — found one in branch '{{name}}'.",
  },
});
