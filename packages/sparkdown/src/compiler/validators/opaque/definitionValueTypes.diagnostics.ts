import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "text-as-time": {
    severity: "warning",
    text: "`{{property}}` takes a time in seconds or `ms`/`s`.",
    example: "{{property}} = {{time}}",
  },
});
