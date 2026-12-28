import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "top-level-statement": {
    severity: "error",
    text: "statement must be inside a scene or branch; the top level holds declarations only",
  },
  "definition-without-define": {
    severity: "error",
    text: "a definition starts with `define`: write `define {{header}} { … }`",
  },
});
