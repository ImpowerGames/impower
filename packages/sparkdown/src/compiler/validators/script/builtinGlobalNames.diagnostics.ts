import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "builtin-global-name": {
    severity: "error",
    text: "`{{name}}` is a builtin global, so it cannot also be the name of a scene or function.",
  },
});
