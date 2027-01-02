import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "store-varargs": {
    severity: "error",
    text: "A `store` is set when the story starts, outside any function, where `...` has no values: give each name its own value, or call a function that returns them.",
  },
  "define-varargs": {
    severity: "error",
    text: "A `{{keyword}}` is set when the story starts, outside any function, where `...` has no values: give the property its own value.",
  },
  "override-varargs": {
    severity: "error",
    text: "An `override` is set when the story starts, outside any function, where `...` has no values: give the property its own value.",
  },
});
