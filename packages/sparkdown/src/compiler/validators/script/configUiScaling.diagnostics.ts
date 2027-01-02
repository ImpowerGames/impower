import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "removed-root-text-size": {
    severity: "warning",
    text: "`config.ui.root_text_size` was removed; use `reference_resolution`, `scale_with_screen_size`, `screen_match_mode` and `match` instead.",
  },
  "invalid-screen-match-mode": {
    severity: "warning",
    text: "`config.ui.screen_match_mode` must be `match`, `expand` or `shrink`.",
  },
  "invalid-screen-match": {
    severity: "warning",
    text: "`config.ui.match` must be a number between 0 and 1.",
  },
  "invalid-scale-with-screen-size": {
    severity: "warning",
    text: "`config.ui.scale_with_screen_size` must be a boolean.",
  },
  "invalid-reference-resolution": {
    severity: "warning",
    text: "`config.ui.reference_resolution` must be a table with positive `width` and `height`.",
  },
  "invalid-reference-resolution-side": {
    severity: "warning",
    text: "`config.ui.reference_resolution.{{side}}` must be a positive number.",
  },
});
