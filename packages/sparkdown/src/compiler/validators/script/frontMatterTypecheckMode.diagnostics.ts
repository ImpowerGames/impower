import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  UnknownTypecheckMode: {
    severity: "warning",
    text: "Unknown type checking mode {{mode}}; the modes are {{modes}}",
  },
});
