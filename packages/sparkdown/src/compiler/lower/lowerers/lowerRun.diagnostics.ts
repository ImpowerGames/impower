import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "empty-run": {
    severity: "error",
    text: "Expected a file path after `run`.",
  },
  "unquoted-run-path": {
    severity: "error",
    text: 'Quote a path: `run "{{path}}"`.',
  },
  "unclosed-run-quote": {
    severity: "error",
    text: "Close the quote: `run {{path}}{{quote}}`.",
  },
});
