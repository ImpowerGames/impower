import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "missing-state-arguments": {
    severity: "warning",
    text: "`@{{state}}` needs its arguments in parentheses right after it, so this block never applies\n> e.g. `@{{state}}(…)`, with no space before `(`",
  },
  "missing-state-arguments-in-alternative": {
    severity: "warning",
    text: "`@{{state}}` needs its arguments in parentheses right after it, so this alternative never matches\n> e.g. `@{{state}}(…)`, with no space before `(`",
  },
  "empty-state-arguments": {
    severity: "warning",
    text: "`@{{state}}` needs an argument between its parentheses, so this block never applies\n> e.g. `@{{state}}(…)`, with the argument between the parentheses",
  },
  "empty-state-arguments-in-alternative": {
    severity: "warning",
    text: "`@{{state}}` needs an argument between its parentheses, so this alternative never matches\n> e.g. `@{{state}}(…)`, with the argument between the parentheses",
  },
  "arguments-on-plain-state": {
    severity: "warning",
    text: "`@{{state}}` takes no arguments, so this block never applies\n> Remove the parentheses after `@{{state}}`",
  },
  "arguments-on-plain-state-in-alternative": {
    severity: "warning",
    text: "`@{{state}}` takes no arguments, so this alternative never matches\n> Remove the parentheses after `@{{state}}`",
  },
  "layer-in-show-state": {
    severity: "warning",
    text: "`@show` takes no arguments, so this block never applies\n> Write `@showing({{layer}})` to apply while `{{layer}}` is on screen, or remove the parentheses after `@show`",
  },
  "layer-in-show-state-in-alternative": {
    severity: "warning",
    text: "`@show` takes no arguments, so this alternative never matches\n> Write `@showing({{layer}})` to apply while `{{layer}}` is on screen, or remove the parentheses after `@show`",
  },
  "missing-theme-scheme": {
    severity: "warning",
    text: "`@theme` takes `(light)` or `(dark)` right after it, so this block never applies\n> e.g. `(@theme(dark)) { text_color = \"slate90\" }`",
  },
  "missing-theme-scheme-in-alternative": {
    severity: "warning",
    text: "`@theme` takes `(light)` or `(dark)` right after it, so this alternative never matches\n> e.g. `(@theme(dark)) { text_color = \"slate90\" }`",
  },
  "unknown-theme-scheme": {
    severity: "warning",
    text: "`@theme` takes `(light)` or `(dark)`, not `{{arguments}}`, so this block never applies\n> e.g. `(@theme(dark)) { text_color = \"slate90\" }`",
  },
  "unknown-theme-scheme-in-alternative": {
    severity: "warning",
    text: "`@theme` takes `(light)` or `(dark)`, not `{{arguments}}`, so this alternative never matches\n> e.g. `(@theme(dark)) { text_color = \"slate90\" }`",
  },
  "unknown-selector-state": {
    severity: "warning",
    text: "`@{{state}}` is not a known state, so this block never applies\n> States are the player's names such as `@hovered`, `@focused`, `@pressed`, `@first` and `@before`",
  },
  "unknown-selector-state-in-alternative": {
    severity: "warning",
    text: "`@{{state}}` is not a known state, so this alternative never matches\n> States are the player's names such as `@hovered`, `@focused`, `@pressed`, `@first` and `@before`",
  },
  "unclosed-selector-parameters": {
    severity: "error",
    text: "Missing ')' to close the selector's parameter list",
  },
});
