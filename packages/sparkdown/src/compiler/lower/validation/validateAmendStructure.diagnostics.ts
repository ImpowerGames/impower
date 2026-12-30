import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unclosed-amendment": {
    severity: "warning",
    text: "This `{{mode}}` is missing its closing `}`: `{{form}}`. Without it, every line up to the next `scene` or `branch`, or the end of the file, is read as part of this `{{mode}}`.",
  },
});
