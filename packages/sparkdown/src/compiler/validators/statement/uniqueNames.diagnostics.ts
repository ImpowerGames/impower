import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "declared-name-of-builtin": {
    severity: "error",
    text: "`{{name}}` is already the name of a built-in {{kind_taken}}, so a {{kind}} cannot be named `{{name}}`.",
  },
  "declared-name-in-use": {
    severity: "error",
    text: "`{{name}}` is already the name of a {{kind_taken}}, declared at line {{line}}, so a {{kind}} cannot be named `{{name}}`.",
  },
  "declared-name-in-use-in-other-file": {
    severity: "error",
    text: "`{{name}}` is already the name of a {{kind_taken}}, declared at line {{line}} of `{{path}}`, so a {{kind}} cannot be named `{{name}}`.",
  },
  "declared-name-of-target": {
    severity: "error",
    text: "`{{name}}` is already the name of an element that the story fills in, so a {{kind}} cannot be named `{{name}}`.",
  },
  "declared-name-of-keyword": {
    severity: "error",
    text: "`{{name}}` is a keyword of layouts and components, so a {{kind}} cannot be named `{{name}}`.",
  },
  "layout-named-after-element": {
    severity: "error",
    text: "`{{name}}` is already the name of a built-in element, so a layout cannot be named `{{name}}`.",
  },
  "declared-builtin-element": {
    severity: "error",
    text: "`{{name}}` is a built-in element and cannot be declared again. Restyle it with `override style.{{name}} { … }`, or build on it in a component of another name.",
    example: "component fancy { {{name}} { slot } }",
  },
  "replaced-builtin-element": {
    severity: "error",
    text: "`{{name}}` is a built-in element and cannot be replaced. Restyle it with `override style.{{name}} { … }`, or build on it in a component of another name.",
    example: "component fancy { {{name}} { slot } }",
  },
  "element-name-of-builtin-layout": {
    severity: "error",
    text: "`{{name}}` is already the name of a built-in layout, so an element cannot be named `{{name}}`.",
  },
  "element-name-in-use": {
    severity: "error",
    text: "`{{name}}` is already the name of a layout, declared at line {{line}}, so an element cannot be named `{{name}}`.",
  },
  "element-name-in-use-in-other-file": {
    severity: "error",
    text: "`{{name}}` is already the name of a layout, declared at line {{line}} of `{{path}}`, so an element cannot be named `{{name}}`.",
  },
  "class-name-of-builtin": {
    severity: "error",
    text: "`{{name}}` is already the name of a built-in {{kind_taken}}, so a class cannot be named `{{name}}`.",
  },
  "class-name-in-use": {
    severity: "error",
    text: "`{{name}}` is already the name of a {{kind_taken}}, declared at line {{line}}, so a class cannot be named `{{name}}`.",
  },
  "class-name-in-use-in-other-file": {
    severity: "error",
    text: "`{{name}}` is already the name of a {{kind_taken}}, declared at line {{line}} of `{{path}}`, so a class cannot be named `{{name}}`.",
  },
  "class-name-of-element": {
    severity: "error",
    text: "`{{name}}` is already the name of a built-in element, so a class cannot be named `{{name}}`.",
  },
  "class-name-of-target": {
    severity: "error",
    text: "`{{name}}` is already the name of an element that the story fills in, so a class cannot be named `{{name}}`.",
  },
});
