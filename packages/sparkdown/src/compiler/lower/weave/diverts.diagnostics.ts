import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unread-divert-argument": {
    severity: "error",
    text: "Unexpected `{{text}}` in this divert's arguments.",
  },
  "second-divert-arguments": {
    severity: "error",
    text: "A divert passes one argument list; `{{text}}` is not passed.",
  },
  "text-after-divert-target": {
    severity: "error",
    text: "Unexpected `{{text}}` after this divert's target.",
  },
  "text-after-divert-arrow": {
    severity: "error",
    text: "Unexpected `{{text}}` after this divert's arrow.",
  },
  "load-without-target": {
    severity: "warning",
    text: "`load` needs a target: `->->` returns rather than diverting.",
  },
  "load-with-several-targets": {
    severity: "warning",
    text: "`load` applies to a single target; split the chain into separate arrows.",
  },
});
