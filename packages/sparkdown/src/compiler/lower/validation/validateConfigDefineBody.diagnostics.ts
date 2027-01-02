import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "invalid-framing-zoom": {
    severity: "error",
    text: "`zoom` should be a number above zero, where `1` is the picture's size on its layer.",
    example: "zoom = 1.2",
  },
  "invalid-framing-x": {
    severity: "error",
    text: "`x` should be a percentage, where `0%` sets the picture's left edge on the layer's and `100%` its right edge.",
    example: 'x = "60%"',
  },
  "invalid-framing-y": {
    severity: "error",
    text: "`y` should be a percentage, where `0%` sets the picture's top edge on the layer's and `100%` its bottom edge.",
    example: 'y = "60%"',
  },
  "unknown-framing-field": {
    severity: "error",
    text: "`{{field}}` is not a framing field. A framing sets `x`, `y` and `zoom`.",
    example: 'define framing.sofa { x = "60%", y = "100%", zoom = 1.2 }',
  },
  "invalid-start-after": {
    severity: "warning",
    text: "`start_after` should be `resize`, where the text waits for its box to have its size, `motion`, where it waits until nothing in its box is moving, or `nothing`, where it starts with the line.",
  },
});
