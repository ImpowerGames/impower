import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "prop-on-several-elements": {
    severity: "warning",
    text: "`{{written}}` is not applied: `{{component}}` shows several elements or components side by side, and a prop or an event written on its use needs one to go to. Wrap the body of `{{component}}` in one element, such as `box { … }`.",
  },
  "prop-without-outer-element": {
    severity: "warning",
    text: "`{{written}}` is not applied: `{{component}}` has no outer element of its own for it to go to. Wrap the body of `{{component}}` in one element, such as `box { … }`.",
  },
  "prop-on-slot-only": {
    severity: "warning",
    text: "`{{written}}` is not applied while `{{component}}` shows only its slot. Wrap the body of `{{component}}` in one element, such as `box { … }`.",
  },
  "prop-while-several-elements": {
    severity: "warning",
    text: "`{{written}}` is not applied while `{{component}}` shows: `{{component}}` shows several elements or components side by side, and a prop or an event written on its use needs one to go to. Wrap the body of `{{component}}` in one element, such as `box { … }`.",
  },
  "prop-while-no-outer-element": {
    severity: "warning",
    text: "`{{written}}` is not applied while `{{component}}` shows: `{{component}}` has no outer element of its own for it to go to. Wrap the body of `{{component}}` in one element, such as `box { … }`.",
  },
  "quoted-component-text": {
    severity: "warning",
    text: "Quoted text written on `{{component}}` is not shown. Pass it in parentheses straight after the name: `{{call}}`.",
  },
  "quoted-text-without-parameter": {
    severity: "warning",
    text: "Quoted text written on `{{component}}` is not shown. Give the component a parameter, as in `component {{component}}(label)`. Pass it in parentheses straight after the name: `{{call}}`.",
  },
});
