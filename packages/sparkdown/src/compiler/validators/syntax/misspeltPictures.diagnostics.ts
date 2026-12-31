import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "picture-without-kind": {
    severity: "error",
    text: "`{{reference}}` is not a value. A picture is written `image.{{reference}}`.",
  },
});
