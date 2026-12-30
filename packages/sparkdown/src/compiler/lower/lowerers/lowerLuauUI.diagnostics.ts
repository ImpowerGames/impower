import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "content-component-name": {
    severity: "warning",
    text: "This component is ignored, because `content` is the built-in element that shows a line. Give the component another name.",
  },
  "built-in-component-name": {
    severity: "warning",
    text: "`{{name}}` is a built-in element of streams and casts, so a component cannot be named `{{name}}`; this component is ignored.",
  },
});
