import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "doubled-colon-in-picture": {
    severity: "warning",
    text: "`::` gives the picture the type `{{option}}`, and there is no such type. A picture's option starts with one `:`.",
    example: "image.{{picture}}:{{option}}",
  },
});
