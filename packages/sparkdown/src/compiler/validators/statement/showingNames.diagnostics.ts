import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "showing-name": {
    severity: "warning",
    text: "No layout or element is named `{{name}}`.",
  },
});
