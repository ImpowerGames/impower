import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "divert-in-choice-text": {
    severity: "error",
    text: "A choice's text cannot hold the divert `-> {{target}}`. Write it on a line under the choice.",
  },
});
