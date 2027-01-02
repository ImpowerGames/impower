import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "missing-state-arguments": {
    severity: "warning",
    text: "`@{{state}}` needs its arguments in parentheses right after it, with no space before `(`, so this block never applies.",
    example: "@{{state}}(…)",
  },
  "missing-state-arguments-in-alternative": {
    severity: "warning",
    text: "`@{{state}}` needs its arguments in parentheses right after it, with no space before `(`, so this alternative never matches.",
    example: "@{{state}}(…)",
  },
  "empty-state-arguments": {
    severity: "warning",
    text: "`@{{state}}` needs an argument between its parentheses, so this block never applies.",
    example: "@{{state}}(…)",
  },
  "empty-state-arguments-in-alternative": {
    severity: "warning",
    text: "`@{{state}}` needs an argument between its parentheses, so this alternative never matches.",
    example: "@{{state}}(…)",
  },
  "arguments-on-plain-state": {
    severity: "warning",
    text: "`@{{state}}` takes no arguments, so this block never applies.\nRemove the parentheses after `@{{state}}`.",
  },
  "arguments-on-plain-state-in-alternative": {
    severity: "warning",
    text: "`@{{state}}` takes no arguments, so this alternative never matches.\nRemove the parentheses after `@{{state}}`.",
  },
  "layer-in-show-state": {
    severity: "warning",
    text: "`@show` takes no arguments, so this block never applies.\nWrite `@showing({{layer}})` to apply while `{{layer}}` is on screen, or remove the parentheses after `@show`.",
  },
  "layer-in-show-state-in-alternative": {
    severity: "warning",
    text: "`@show` takes no arguments, so this alternative never matches.\nWrite `@showing({{layer}})` to apply while `{{layer}}` is on screen, or remove the parentheses after `@show`.",
  },
  "missing-theme-scheme": {
    severity: "warning",
    text: "`@theme` takes `(light)` or `(dark)` right after it, so this block never applies.",
    example: '(@theme(dark)) { text_color = "slate90" }',
  },
  "missing-theme-scheme-in-alternative": {
    severity: "warning",
    text: "`@theme` takes `(light)` or `(dark)` right after it, so this alternative never matches.",
    example: '(@theme(dark)) { text_color = "slate90" }',
  },
  "unknown-theme-scheme": {
    severity: "warning",
    text: "`@theme` takes `(light)` or `(dark)`, not `{{arguments}}`, so this block never applies.",
    example: '(@theme(dark)) { text_color = "slate90" }',
  },
  "unknown-theme-scheme-in-alternative": {
    severity: "warning",
    text: "`@theme` takes `(light)` or `(dark)`, not `{{arguments}}`, so this alternative never matches.",
    example: '(@theme(dark)) { text_color = "slate90" }',
  },
  "unknown-selector-state": {
    severity: "warning",
    text: "`@{{state}}` is not a known state, so this block never applies.\nThe player's names `@hovered`, `@focused`, `@pressed`, `@first` and `@before` are states.",
  },
  "unknown-selector-state-in-alternative": {
    severity: "warning",
    text: "`@{{state}}` is not a known state, so this alternative never matches.\nThe player's names `@hovered`, `@focused`, `@pressed`, `@first` and `@before` are states.",
  },
  "unclosed-selector-parameters": {
    severity: "error",
    text: "Missing `)` to close the selector's parameter list.",
  },
});
