import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "option-in-pose-container": {
    severity: "error",
    text: "Use `state` to choose an attribute state: `state = \"closed\"`.",
  },
  "partner-with-itself": {
    severity: "warning",
    text: "`partner` names only `{{label}}` itself, which pairs by name just as leaving `partner` out does.",
  },
  "repeated-partner": {
    severity: "warning",
    text: "`{{label}}` is listed twice in `partner`; its first mention sets its rank.",
  },
});
