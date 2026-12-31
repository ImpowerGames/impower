import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unread-statement": {
    severity: "error",
    text: "This `{{keyword}}` statement cannot run here: its line is not read as a `{{keyword}}` statement.",
  },
});
