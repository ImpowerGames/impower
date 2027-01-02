import { defineDiagnostics } from "../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unloaded-type-checker": {
    severity: "warning",
    text: "Types could not be checked, because the type checker did not load ({{failure}}).",
  },
  "slow-type-check": {
    severity: "warning",
    text: "Types could not be checked, because the check took longer than {{seconds}} seconds.",
  },
  "type-checker-out-of-memory": {
    severity: "warning",
    text: "Types could not be checked, because the type checker ran out of memory.",
  },
  "failed-type-checker": {
    severity: "warning",
    text: "Types could not be checked, because the type checker failed ({{failure}}).",
  },
  "failed-type-checker-without-message": {
    severity: "warning",
    text: "Types could not be checked, because the type checker failed.",
  },
});
