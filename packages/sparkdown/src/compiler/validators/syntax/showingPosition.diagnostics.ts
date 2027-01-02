import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "showing-state-after-combinator": {
    severity: "warning",
    text: "`@showing` cannot be written in a compound after a combinator, so this block never applies.\nWrite it as a state of the style's own selector, and put the rule of a part inside it; the style's own properties are its look while the name is not showing.",
    example: "(@showing(action)) { (>> frame) { … } }",
  },
  "showing-state-in-argument": {
    severity: "warning",
    text: "`@showing` cannot be written inside an argument, so this block never applies.\nWrite it as a state of the style's own selector; the style's own properties are its look while the name is not showing.",
    example: "(@showing(action) @hovered)",
  },
  "showing-state-in-parentheses": {
    severity: "warning",
    text: "`@showing` cannot be written inside parentheses, so this block never applies.\nWrite it as a state of the style's own selector; the style's own properties are its look while the name is not showing.",
    example: "(@showing(action) @hovered)",
  },
  "showing-state-in-function": {
    severity: "warning",
    text: "`@showing` cannot be written inside `{{function}}(…)`, so this block never applies.\nWrite it as a state of the style's own selector; the style's own properties are its look while the name is not showing.",
    example: "(@showing(action) @hovered)",
  },
  "showing-state-in-prelude": {
    severity: "warning",
    text: "`@showing` cannot be written inside an `{{at_rule}}` prelude, so this block never applies.\nWrite it as a state of the style's own selector; the style's own properties are its look while the name is not showing.",
    example: "(@showing(action) @hovered)",
  },
  "variant-state-after-combinator": {
    severity: "warning",
    text: "`@variant` cannot be written in a compound after a combinator, so this block never applies.\nWrite it as a state of the style's own selector, and put the rule of a part inside it; the style's own properties are its look while the newest line has another variant.",
    example: "(@variant(shout)) { (>> content) { … } }",
  },
  "variant-state-in-argument": {
    severity: "warning",
    text: "`@variant` cannot be written inside an argument, so this block never applies.\nWrite it as a state of the style's own selector; the style's own properties are its look while the newest line has another variant.",
    example: "(@variant(shout) @hovered)",
  },
  "variant-state-in-parentheses": {
    severity: "warning",
    text: "`@variant` cannot be written inside parentheses, so this block never applies.\nWrite it as a state of the style's own selector; the style's own properties are its look while the newest line has another variant.",
    example: "(@variant(shout) @hovered)",
  },
  "variant-state-in-function": {
    severity: "warning",
    text: "`@variant` cannot be written inside `{{function}}(…)`, so this block never applies.\nWrite it as a state of the style's own selector; the style's own properties are its look while the newest line has another variant.",
    example: "(@variant(shout) @hovered)",
  },
  "variant-state-in-prelude": {
    severity: "warning",
    text: "`@variant` cannot be written inside an `{{at_rule}}` prelude, so this block never applies.\nWrite it as a state of the style's own selector; the style's own properties are its look while the newest line has another variant.",
    example: "(@variant(shout) @hovered)",
  },
  "speaker-state-after-combinator": {
    severity: "warning",
    text: "`@speaker` cannot be written in a compound after a combinator, so this block never applies.\nWrite it as a state of the style's own selector, and put the rule of a part inside it; the style's own properties are its look while someone else speaks the newest line.",
    example: "(@speaker(bunny)) { (>> content) { … } }",
  },
  "speaker-state-in-argument": {
    severity: "warning",
    text: "`@speaker` cannot be written inside an argument, so this block never applies.\nWrite it as a state of the style's own selector; the style's own properties are its look while someone else speaks the newest line.",
    example: "(@speaker(bunny) @hovered)",
  },
  "speaker-state-in-parentheses": {
    severity: "warning",
    text: "`@speaker` cannot be written inside parentheses, so this block never applies.\nWrite it as a state of the style's own selector; the style's own properties are its look while someone else speaks the newest line.",
    example: "(@speaker(bunny) @hovered)",
  },
  "speaker-state-in-function": {
    severity: "warning",
    text: "`@speaker` cannot be written inside `{{function}}(…)`, so this block never applies.\nWrite it as a state of the style's own selector; the style's own properties are its look while someone else speaks the newest line.",
    example: "(@speaker(bunny) @hovered)",
  },
  "speaker-state-in-prelude": {
    severity: "warning",
    text: "`@speaker` cannot be written inside an `{{at_rule}}` prelude, so this block never applies.\nWrite it as a state of the style's own selector; the style's own properties are its look while someone else speaks the newest line.",
    example: "(@speaker(bunny) @hovered)",
  },
});
