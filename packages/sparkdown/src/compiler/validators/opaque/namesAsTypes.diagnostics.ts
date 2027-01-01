import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "function-as-type": {
    severity: "warning",
    text: "`{{name}}` is a function, not a type.",
  },
  "scene-as-type": {
    severity: "warning",
    text: "`{{name}}` is a scene, not a type.",
  },
  "branch-as-type": {
    severity: "warning",
    text: "`{{name}}` is a branch, not a type.",
  },
  "label-as-type": {
    severity: "warning",
    text: "`{{name}}` is a label, not a type.",
  },
  "constant-as-type": {
    severity: "warning",
    text: "`{{name}}` is a constant, not a type.",
  },
  "store-as-type": {
    severity: "warning",
    text: "`{{name}}` is a store, not a type.",
  },
});
