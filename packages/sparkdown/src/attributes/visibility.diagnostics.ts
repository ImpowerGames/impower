import { defineDiagnostics } from "../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "look-with-closed-eyes": {
    severity: "warning",
    text: "Folder `{{folder}}` has closed eyes, so `look.{{look}}` is not visible. Select `eyes.open` to show the pupils.",
    note: "Artwork layer hierarchy: {{path}}",
  },
});
