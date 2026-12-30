import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "redefined-builtin": {
    severity: "warning",
    text: "Redefinition of {{definition}}, previously defined in the built-in definitions. Use `{{form}}` to change it.",
  },
  "redefined-builtin-with-parent": {
    severity: "warning",
    text: "Redefinition of {{definition}}, previously defined in the built-in definitions. Use `{{form}}` to change it. `override` keeps the parent it was defined with, so `as {{parent}}` is left out.",
  },
  "redefined-builtin-element": {
    severity: "warning",
    text: "Redefinition of {{definition}}, previously defined in the built-in definitions. Use `{{form}}` to replace it.",
  },
  redefinition: {
    severity: "error",
    text: "Redefinition of {{definition}}, previously defined at line {{line}}. Use `{{form}}` to change it.",
  },
  "redefinition-with-parent": {
    severity: "error",
    text: "Redefinition of {{definition}}, previously defined at line {{line}}. Use `{{form}}` to change it. `override` keeps the parent it was defined with, so `as {{parent}}` is left out.",
  },
  "redefinition-of-other-file": {
    severity: "error",
    text: "Redefinition of {{definition}}, previously defined at line {{line}} of `{{path}}`. Use `{{form}}` to change it.",
  },
  "redefinition-of-other-file-with-parent": {
    severity: "error",
    text: "Redefinition of {{definition}}, previously defined at line {{line}} of `{{path}}`. Use `{{form}}` to change it. `override` keeps the parent it was defined with, so `as {{parent}}` is left out.",
  },
  "merged-redefinition": {
    severity: "warning",
    text: "Redefinition of {{definition}}, previously defined at line {{line}}. Use `{{form}}` to change it.",
  },
  "merged-redefinition-with-parent": {
    severity: "warning",
    text: "Redefinition of {{definition}}, previously defined at line {{line}}. Use `{{form}}` to change it. `override` keeps the parent it was defined with, so `as {{parent}}` is left out.",
  },
  "merged-redefinition-of-other-file": {
    severity: "warning",
    text: "Redefinition of {{definition}}, previously defined at line {{line}} of `{{path}}`. Use `{{form}}` to change it.",
  },
  "merged-redefinition-of-other-file-with-parent": {
    severity: "warning",
    text: "Redefinition of {{definition}}, previously defined at line {{line}} of `{{path}}`. Use `{{form}}` to change it. `override` keeps the parent it was defined with, so `as {{parent}}` is left out.",
  },
  "redefined-element": {
    severity: "warning",
    text: "Redefinition of {{definition}}, previously defined at line {{line}}. Use `{{form}}` to replace it.",
  },
  "redefined-element-of-other-file": {
    severity: "error",
    text: "Redefinition of {{definition}}, previously defined at line {{line}} of `{{path}}`. Use `{{form}}` to replace it.",
  },
});
