import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "stray-include": {
    severity: "error",
    text: "Scripts in the project folder are part of the story. Delete this line.",
  },
});
