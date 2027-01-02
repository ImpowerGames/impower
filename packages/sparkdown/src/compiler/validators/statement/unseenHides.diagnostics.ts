import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unseen-hide": {
    severity: "warning",
    text: "This `with` is not seen: the picture is hidden at once. Give the hide a length with `over`, a delay with `after` or a transition with `using`.",
    example: "using fade",
  },
});
