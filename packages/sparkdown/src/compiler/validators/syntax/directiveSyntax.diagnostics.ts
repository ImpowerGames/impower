import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unknown-command": {
    severity: "warning",
    text: "Unrecognized command: `[[ ]]` commands only support {{commands}}",
  },
  "unknown-audio-control": {
    severity: "warning",
    text: "Unrecognized audio control: Audio commands only support {{controls}}",
  },
  "not-one-video": {
    severity: "error",
    text: "`play` takes one video name\n> e.g. `[[play intro]]`, `[[play intro loop using fade]]`",
  },
  "filter-before-image-name": {
    severity: "error",
    text: "An image name can't start with `{{mark}}`: write the picture's name first, then its filters\n> e.g. `[[portrait~happy]]`",
  },
  "at-without-show": {
    severity: "warning",
    text: "`at` places a picture as it is shown, so it belongs on `show` or a bare picture line, not on `{{control}}`\n> To move a layer's picture, write `to`: `[[animate backdrop to left over 2s]]`",
  },
  "at-without-picture": {
    severity: "warning",
    text: "`at` places the picture this line shows, and this line names no picture\n> e.g. `[[show backdrop bg_apartment at right]]`",
  },
  "at-outside-picture-line": {
    severity: "warning",
    text: "`at` places a picture as it is shown, so it belongs on `show` or a bare picture line\n> e.g. `[[show backdrop bg_apartment at right]]`",
  },
  "to-without-animate": {
    severity: "warning",
    text: "`to` moves a layer's picture, so it belongs on `animate`, not on `{{control}}`\n> e.g. `[[animate backdrop to sofa over 1s]]`; to place a picture as it is shown, write `at`",
  },
  "to-on-bare-picture-line": {
    severity: "warning",
    text: "`to` moves a layer's picture, so it belongs on `animate`, not on a bare picture line\n> e.g. `[[animate backdrop to sofa over 1s]]`; to place a picture as it is shown, write `at`",
  },
  "picture-on-animate-to": {
    severity: "warning",
    text: "`to` moves the picture the layer already shows, so an `animate … to` line names no picture\n> e.g. `[[animate backdrop to sofa over 1s]]`",
  },
  "untimed-clause": {
    severity: "warning",
    text: "`{{clause}}` times nothing here: this line has no show, hide or travel of its own. Write it after the `with` it should time.",
  },
  "using-on-sound-line": {
    severity: "error",
    text: "`using` names how a picture arrives or leaves, so it does not belong on a sound line\n> e.g. `[[show portrait hero using fade]]`",
  },
  "using-on-clear": {
    severity: "error",
    text: "`using` names how a layout arrives or leaves, and `clear` opens and closes none\n> e.g. `[[close inventory using fade]]`",
  },
  "using-on-animate-without-picture": {
    severity: "error",
    text: "`using` names how the picture an `animate` adds arrives, and this `animate` names no picture\n> e.g. `[[animate backdrop dusk using fade]]`",
  },
  "second-using": {
    severity: "error",
    text: "A line takes one `using`\n> e.g. `[[{{line}} using fade with shake]]`",
  },
  "second-with": {
    severity: "error",
    text: "A sound line takes one `with`\n> e.g. `((play music theme with echo))`",
  },
  "value-after-flag": {
    severity: "error",
    text: "`{{flag}}` is a flag and cannot take an argument",
  },
  "missing-animation-name": {
    severity: "error",
    text: "`with` should be followed by the name of an animation\n> e.g. `with shake`",
  },
  "missing-modulation-name": {
    severity: "error",
    text: "`with` should be followed by the name of a modulation\n> e.g. `with echo`",
  },
  "missing-transition-name": {
    severity: "error",
    text: "`using` should be followed by the name of a transition\n> e.g. `using fade`",
  },
  "missing-ease-name": {
    severity: "error",
    text: "`ease` should be followed by the name of an ease\n> e.g. `ease linear`",
  },
  "missing-clause-time": {
    severity: "error",
    text: "`{{clause}}` should be followed by a time value\n> e.g. `{{clause}} 2`, `{{clause}} 2s`, `{{clause}} 200ms`",
  },
  "missing-framing-name": {
    severity: "error",
    text: "`{{clause}}` should be followed by the name of a framing\n> e.g. `{{clause}} left`, `{{clause}} sofa`",
  },
  "missing-fade-level": {
    severity: "error",
    text: "`to` should be followed by a number greater than 0\n> e.g. `to 0`, `to 0.5`, `to 1`",
  },
  "to-on-close": {
    severity: "error",
    text: "`close` takes no `to`: it closes the whole layout, as `[[close {{layout}}]]`",
  },
  "to-on-clear": {
    severity: "error",
    text: "`clear` takes no `to`: it clears the layout wherever it shows, as `[[clear {{layout}}]]`",
  },
  "late-layout-path": {
    severity: "error",
    text: "`to` comes right after the layout it opens inside, before the line's other words\n> e.g. `[[{{line}}]]`",
  },
  "missing-inner-layout": {
    severity: "error",
    text: "`to` should be followed by the name of a layout that shows inside `{{layout}}`, as `[[{{line}}]]`",
  },
  "unclosed-directive": {
    severity: "warning",
    text: "This `{{opener}}` opens no directive, because no `{{closer}}` closes it before the line ends or a choice's square bracket starts or ends, so the game shows it as text. Close it inside the same part of the line.",
  },
  "unclosed-directive-in-story-text": {
    severity: "warning",
    text: "This `{{opener}}` opens no directive, because no `{{closer}}` closes it before the story text's closing backtick, so the game shows it as text. Close it inside the same story text.",
  },
});
