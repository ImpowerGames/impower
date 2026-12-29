import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "local-outside-flow": {
    severity: "error",
    text: "local declaration must be inside a scene, branch or function; use store or const at the top level",
  },
  "store-inside-flow": {
    severity: "error",
    text: "store declaration must be at the top level; assign it here with & name = value instead",
  },
  "store-inside-function": {
    severity: "error",
    text: "store declaration must be at the top level; assign it here with name = value instead",
  },
  "definition-inside-flow": {
    severity: "error",
    text: "{{keyword}} must be at the top level",
  },
  "declaration-inside-flow": {
    severity: "error",
    text: "{{keyword}} declaration must be at the top level",
  },
});
