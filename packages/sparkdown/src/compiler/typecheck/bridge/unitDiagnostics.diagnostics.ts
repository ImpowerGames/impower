import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unchecked-scene": {
    severity: "warning",
    text: "The types in this scene could not be checked, because the type checker failed: {{failure}}",
  },
  "unchecked-branch": {
    severity: "warning",
    text: "The types in this branch could not be checked, because the type checker failed: {{failure}}",
  },
  "unchecked-functions-and-top-level": {
    severity: "warning",
    text: "The types in this file could not be checked, because the type checker failed on its functions and its code outside scenes and branches: {{failure}}",
  },
  "unchecked-file": {
    severity: "warning",
    text: "The types in this file could not be checked, because the type checker failed: {{failure}}",
  },
  "unchecked-definition": {
    severity: "warning",
    text: "The types in this definition could not be checked, because the type checker failed: {{failure}}",
  },
  "unchecked-definitions": {
    severity: "warning",
    text: "The types in these definitions could not be checked, because the type checker failed: {{failure}}",
  },
  "unchecked-function": {
    severity: "warning",
    text: "The types in this function could not be checked, because the type checker failed: {{failure}}",
  },
  "unchecked-function-group": {
    severity: "warning",
    text: "The types in these functions could not be checked, because the type checker failed: {{failure}}",
  },
  "unchecked-property-reads": {
    severity: "warning",
    text: "The properties read here could not be checked, because the type checker failed: {{failure}}",
  },
  "unchecked-definition-values": {
    severity: "warning",
    text: "The values in this definition could not be checked, because the type checker failed: {{failure}}",
  },
  "unchecked-new-values": {
    severity: "warning",
    text: "The values given to `new` here could not be checked, because the type checker failed: {{failure}}",
  },
});
