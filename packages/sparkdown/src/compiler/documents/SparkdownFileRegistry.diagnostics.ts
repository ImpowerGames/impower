import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "incompatible-attribute-vocabulary": {
    severity: "warning",
    text: "Portrait \"{{name}}\" has incompatible cached attribute metadata. Reload the SVG source to rebuild its attributes.",
  },
});
