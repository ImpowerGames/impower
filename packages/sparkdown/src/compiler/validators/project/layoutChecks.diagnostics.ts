import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "speaker-name": {
    severity: "warning",
    text: "No character is named `{{name}}`.",
  },
  "variant-layouts": {
    severity: "warning",
    text: "`{{variant}}` {{kind}} lines could open {{layouts}}. Limit only one layout's elements to a variant.",
  },
});
