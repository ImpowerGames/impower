import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "missing-parent-name": {
    severity: "error",
    text: "This {{declaration}} has no parent name after `as`. Write `{{header_with_parent}}`, or leave out `as`: `{{header}}`.",
  },
  "missing-parent-name-in-amendment": {
    severity: "warning",
    text: "This {{declaration}} has no parent name after `as`. Write `{{header_with_parent}}`, or leave out `as`: `{{header}}`.",
  },
});
