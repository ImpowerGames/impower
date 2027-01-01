import { defineDiagnostics } from "../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "odd-space-in-layer-name": {
    severity: "warning",
    text: "Layer \"{{layer}}\" holds a space character that is not an ordinary space. Separate its words with ordinary spaces.",
  },
  "odd-space-in-artwork-layer-name": {
    severity: "warning",
    text: "Layer \"{{layer}}\" holds a space character that is not an ordinary space. Separate its words with ordinary spaces. (Layer hierarchy: {{path}}.)",
  },
  "invalid-layer-label": {
    severity: "warning",
    text: "Layer \"{{layer}}\" needs a plain name or group.option condition; use underscores inside words.",
  },
  "invalid-artwork-layer-label": {
    severity: "warning",
    text: "Layer \"{{layer}}\" needs a plain name or group.option condition; use underscores inside words. (Layer hierarchy: {{path}}.)",
  },
  "invalid-layer-condition": {
    severity: "warning",
    text: "Layer \"{{layer}}\" has invalid condition \"{{condition}}\"; write group.option and put default last.",
  },
  "invalid-artwork-layer-condition": {
    severity: "warning",
    text: "Layer \"{{layer}}\" has invalid condition \"{{condition}}\"; write group.option and put default last. (Layer hierarchy: {{path}}.)",
  },
});
