import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "no-start-scene": {
    severity: "error",
    text: "No scene named `start`; add one for the story to begin in.",
  },
});
