import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "content-component-name": {
    severity: "warning",
    text: "`content` is the built-in element that shows a line, so a component cannot be named `content`. This component is ignored.",
  },
});
