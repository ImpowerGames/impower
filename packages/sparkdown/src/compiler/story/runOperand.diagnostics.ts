import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unread-luau-file": {
    severity: "error",
    text: "`{{file}}` is not read. Rename it to `{{file_renamed}}`.",
  },
});
