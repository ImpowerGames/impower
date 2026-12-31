import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "stray-type-continuation": {
    severity: "error",
    text: "`{{text}}` continues a type, but the line before it does not end in one.",
  },
  "stray-continuation": {
    severity: "error",
    text: "`{{text}}` continues the line before it, which does not end in a value it can continue. Join it to the value it continues.",
  },
  "stray-continuation-of-cast": {
    severity: "error",
    text: "`{{text}}` continues the line before it, which does not end in a value it can continue. To access the value the cast gives, put the cast in parentheses: `(value :: type)`.",
  },
  "extra-type-qualifier": {
    severity: "error",
    text: "A type name takes at most one module prefix\n> e.g. `types.Button`, not `types.ui.Button`",
  },
});
