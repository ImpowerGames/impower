import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "prop-on-several-elements": {
    severity: "warning",
    text: "`{{written}}` is not applied: `{{component}}` shows several elements or components side by side, and a prop or an event written on its use needs one to go to. Wrap the body of `{{component}}` in one element.",
    example: "box { … }",
  },
  "prop-without-outer-element": {
    severity: "warning",
    text: "`{{written}}` is not applied: `{{component}}` has no outer element of its own for it to go to. Wrap the body of `{{component}}` in one element.",
    example: "box { … }",
  },
  "prop-on-slot-only": {
    severity: "warning",
    text: "`{{written}}` is not applied while `{{component}}` shows only its slot. Wrap the body of `{{component}}` in one element.",
    example: "box { … }",
  },
  "prop-while-several-elements": {
    severity: "warning",
    text: "`{{written}}` is not applied while `{{component}}` shows: `{{component}}` shows several elements or components side by side, and a prop or an event written on its use needs one to go to. Wrap the body of `{{component}}` in one element.",
    example: "box { … }",
  },
  "prop-while-no-outer-element": {
    severity: "warning",
    text: "`{{written}}` is not applied while `{{component}}` shows: `{{component}}` has no outer element of its own for it to go to. Wrap the body of `{{component}}` in one element.",
    example: "box { … }",
  },
  "quoted-text-beside-argument": {
    severity: "warning",
    text: "Quoted text written on `{{component}}` is not shown, because the parentheses after the name already give the first argument. Write the text in one of the two places.",
  },
  "quoted-text-without-parameter": {
    severity: "warning",
    text: "Quoted text written on `{{component}}` is not shown. Give the component a parameter for it.",
    example: "component {{component}}(label)",
  },
  "option-in-dropdown": {
    severity: "error",
    text: "An `option` cannot be written in a `dropdown`, which is a button that opens a `list`. Write a `select` for the player to pick an `option` from.",
    example: 'select #value={size} { option "Small"; option "Large" }',
  },
});
