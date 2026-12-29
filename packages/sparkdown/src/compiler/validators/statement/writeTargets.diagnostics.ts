import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "undeclared-line-target": {
    severity: "warning",
    text: "No layout shows `@{{target}}:` lines, so this line draws nothing. Declare a layout for them.",
    example: "layout {{target}} { content { text } }",
  },
});
