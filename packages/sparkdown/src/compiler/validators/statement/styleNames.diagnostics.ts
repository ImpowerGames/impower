import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "part-style": {
    severity: "warning",
    text: "`{{name}}` is not a layout or a component, so `style.{{name}}` styles nothing. Write it inside the style of the {{kind}} that holds it.",
    example: "{{mode}} style.{{owner}} { ({{selector}}) { … } }",
  },
  "part-style-of-several": {
    severity: "warning",
    text: "`{{name}}` is not a layout or a component, so `style.{{name}}` styles nothing. Write it inside the style of the one that should show it, {{owners}}.",
    example: "{{mode}} style.{{owner}} { ({{selector}}) { … } }",
  },
  "part-style-of-outer-element": {
    severity: "warning",
    text: "`{{name}}` is not a layout or a component, so `style.{{name}}` styles nothing. It is the outer element of the component `{{owner}}`, so write its look in `style.{{owner}}`.",
  },
  "part-style-of-root": {
    severity: "warning",
    text: "`{{name}}` is the element that holds every layout, not a layout or a component, so `style.{{name}}` styles nothing. Write the look inside the style of each layout that should have it.",
    example: "override style.dialogue { (>> bold) { … } }",
  },
  "part-style-without-owner": {
    severity: "warning",
    text: "`{{name}}` is not a layout or a component, so `style.{{name}}` styles nothing. Name a layout or a component, or write `(>> {{name}}) { … }` inside the style of the one that shows it.",
  },
});
