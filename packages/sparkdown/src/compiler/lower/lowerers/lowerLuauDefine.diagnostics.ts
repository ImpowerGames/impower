import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "repeated-property": {
    severity: "error",
    text: "Duplicate identifier `{{name}}`. A property named `{{name}}` already exists on line {{line}}.",
  },
});
