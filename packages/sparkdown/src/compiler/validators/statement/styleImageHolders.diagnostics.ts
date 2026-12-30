import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "style-image-holder": {
    severity: "warning",
    text: "`{{target}}` has no `image` to show a picture in.",
  },
});
