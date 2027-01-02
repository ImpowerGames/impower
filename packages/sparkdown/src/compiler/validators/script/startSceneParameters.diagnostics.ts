import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "start-scene-parameters": {
    severity: "error",
    text: "`scene start` cannot take parameters; the story starts there with none.",
  },
});
