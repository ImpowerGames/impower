import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unknown-tag": {
    severity: "warning",
    text: "Unknown tag `<{{tag}}>`; the player removes it from the text and does nothing else.",
  },
  "colon-before-tag-value": {
    severity: "warning",
    text: "Unknown tag `<{{tag}}>`; the player removes it from the text and does nothing else.\nA tag's value follows an equals sign: `<{{tag_equals}}>`.",
  },
  "ignored-tag-value": {
    severity: "warning",
    text: "Effect tag `<{{tag}}>` takes no value; the player ignores `={{value}}` and plays `<{{tag}}>`.",
  },
  "ignored-closing-tag-value": {
    severity: "warning",
    text: "Closing effect tag `</{{tag}}>` takes no value; the player ignores `={{value}}`.",
  },
});
