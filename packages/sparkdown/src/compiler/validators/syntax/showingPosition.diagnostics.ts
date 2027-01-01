import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "showing-state-after-combinator": {
    severity: "warning",
    text: "`@showing` cannot be written in a compound after a combinator, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@showing(action) @hovered)`, and put the rule of a part inside it, as in `(@showing(action)) { (>> frame) { … } }`; the style's own properties are its look while the name is not showing",
  },
  "showing-state-in-argument": {
    severity: "warning",
    text: "`@showing` cannot be written inside an argument, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@showing(action) @hovered)`; the style's own properties are its look while the name is not showing",
  },
  "showing-state-in-parentheses": {
    severity: "warning",
    text: "`@showing` cannot be written inside parentheses, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@showing(action) @hovered)`; the style's own properties are its look while the name is not showing",
  },
  "showing-state-in-function": {
    severity: "warning",
    text: "`@showing` cannot be written inside `{{function}}(…)`, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@showing(action) @hovered)`; the style's own properties are its look while the name is not showing",
  },
  "showing-state-in-prelude": {
    severity: "warning",
    text: "`@showing` cannot be written inside an `{{at_rule}}` prelude, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@showing(action) @hovered)`; the style's own properties are its look while the name is not showing",
  },
  "variant-state-after-combinator": {
    severity: "warning",
    text: "`@variant` cannot be written in a compound after a combinator, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@variant(shout) @hovered)`, and put the rule of a part inside it, as in `(@variant(shout)) { (>> content) { … } }`; the style's own properties are its look while the newest line has another variant",
  },
  "variant-state-in-argument": {
    severity: "warning",
    text: "`@variant` cannot be written inside an argument, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@variant(shout) @hovered)`; the style's own properties are its look while the newest line has another variant",
  },
  "variant-state-in-parentheses": {
    severity: "warning",
    text: "`@variant` cannot be written inside parentheses, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@variant(shout) @hovered)`; the style's own properties are its look while the newest line has another variant",
  },
  "variant-state-in-function": {
    severity: "warning",
    text: "`@variant` cannot be written inside `{{function}}(…)`, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@variant(shout) @hovered)`; the style's own properties are its look while the newest line has another variant",
  },
  "variant-state-in-prelude": {
    severity: "warning",
    text: "`@variant` cannot be written inside an `{{at_rule}}` prelude, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@variant(shout) @hovered)`; the style's own properties are its look while the newest line has another variant",
  },
  "speaker-state-after-combinator": {
    severity: "warning",
    text: "`@speaker` cannot be written in a compound after a combinator, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@speaker(bunny) @hovered)`, and put the rule of a part inside it, as in `(@speaker(bunny)) { (>> content) { … } }`; the style's own properties are its look while someone else speaks the newest line",
  },
  "speaker-state-in-argument": {
    severity: "warning",
    text: "`@speaker` cannot be written inside an argument, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@speaker(bunny) @hovered)`; the style's own properties are its look while someone else speaks the newest line",
  },
  "speaker-state-in-parentheses": {
    severity: "warning",
    text: "`@speaker` cannot be written inside parentheses, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@speaker(bunny) @hovered)`; the style's own properties are its look while someone else speaks the newest line",
  },
  "speaker-state-in-function": {
    severity: "warning",
    text: "`@speaker` cannot be written inside `{{function}}(…)`, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@speaker(bunny) @hovered)`; the style's own properties are its look while someone else speaks the newest line",
  },
  "speaker-state-in-prelude": {
    severity: "warning",
    text: "`@speaker` cannot be written inside an `{{at_rule}}` prelude, so this block never applies.\n> Write it as a state of the style's own selector, as in `(@speaker(bunny) @hovered)`; the style's own properties are its look while someone else speaks the newest line",
  },
});
