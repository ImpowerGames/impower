import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "second-layout-name": {
    severity: "error",
    text: "`{{word}}` is not a clause: `{{control}}` takes one layout.",
  },
  "in-between-layouts": {
    severity: "error",
    text: "`in` is not a clause. To open a layout inside another, write the outer one first and then `to`.",
    example: "[[open menu to settings]]",
  },
  "missing-to-between-layouts": {
    severity: "error",
    text: "`{{word}}` is not a clause. To open a layout inside `{{layout}}`, write `to` before its name: `[[open {{layout}} to {{word}}]]`.",
  },
  "unknown-clause": {
    severity: "error",
    text: "`{{word}}` is not a clause.",
  },
  "unread-clause-text": {
    severity: "error",
    text: "`{{text}}` is not part of a clause.",
  },
  "second-morph-name": {
    severity: "error",
    text: "`{{word}}` is not a clause: `morph` takes one morph name.",
    example: "morph talk_gritted",
  },
  "second-clause-value": {
    severity: "error",
    text: "`{{word}}` is not a clause: `{{clause}}` takes one value.",
  },
  "value-after-bare-clause": {
    severity: "error",
    text: "`{{word}}` is not a clause, and `{{clause}}` takes no value.",
  },
});
