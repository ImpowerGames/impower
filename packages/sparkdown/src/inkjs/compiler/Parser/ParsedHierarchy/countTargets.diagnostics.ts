import { defineDiagnostics } from "../../../../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "arrow-before-count-variable": {
    severity: "error",
    text: "`{{variable}}` is a variable, so remove the `->` before it: `{{call}}({{variable}})`.",
  },
  "unknown-count-target": {
    severity: "error",
    text: "`{{call}}` cannot find a scene, branch or label at `{{target}}`.",
  },
  "count-target-without-arrow": {
    severity: "error",
    text: "Should be `{{call}}(-> {{target}})`. Only a variable that holds a scene, branch or label is written without `->`.",
  },
  "missing-count-target": {
    severity: "error",
    text: "`{{call}}` takes the scene, branch or label to check, written with `->` before its name, as in `{{call}}(-> my_scene)`.",
  },
});
