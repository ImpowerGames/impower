import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "glue-after-load": {
    severity: "error",
    text: "A `load` line cannot end with `..`. Name every asset it loads on the line.",
  },
});
