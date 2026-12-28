import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "content-component-name": {
    severity: "warning",
    text: "This component is ignored, because `content` is the built-in element that shows a line. Give the component another name.",
  },
});
