import { defineDiagnostics } from "../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "conflicting-folder-defaults": {
    severity: "warning",
    text: "Folder \"{{folder}}\" marks multiple defaults for {{group}}: {{options}}. Choose one resting option.",
  },
  "conflicting-artwork-folder-defaults": {
    severity: "warning",
    text: "Folder \"{{folder}}\" marks multiple defaults for {{group}}: {{options}}. Choose one resting option. (Layer hierarchy: {{path}}.)",
  },
  "contradictory-inherited-condition": {
    severity: "warning",
    text: "Layer \"{{layer}}\" conflicts with its ancestor conditions for {{group}}; no single explicit {{group}} selection can show both. Check the nested layer names.",
  },
  "contradictory-inherited-artwork-condition": {
    severity: "warning",
    text: "Layer \"{{layer}}\" conflicts with its ancestor conditions for {{group}}; no single explicit {{group}} selection can show both. Check the nested layer names. (Layer hierarchy: {{path}}.)",
  },
  "rare-attribute-option": {
    severity: "warning",
    text: "Option \"{{option}}\" appears once and resembles \"{{option_similar}}\" used in {{layer_count}} layers; check its spelling.",
  },
  "rare-artwork-attribute-option": {
    severity: "warning",
    text: "Option \"{{option}}\" appears once and resembles \"{{option_similar}}\" used in {{layer_count}} layers; check its spelling. (Layer hierarchy: {{path}}.)",
  },
});
