import { defineDiagnostics } from "../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "layer-opacity-out-of-range": {
    severity: "error",
    text: "`opacity` must be between 0 and 1.",
  },
  "invalid-layer-opacity": {
    severity: "error",
    text: "`opacity` is a number from 0 to 1, or a percentage.",
  },
  "container-as-layer-property": {
    severity: "error",
    text: "`{{property}}` takes a value such as `\"{{example}}\"`, not a container.",
  },
  "empty-layer-property": {
    severity: "error",
    text: "`{{property}}` needs a value.",
  },
  "unsafe-layer-property": {
    severity: "error",
    text: "`{{property}}` holds plain ASCII with no quotes, braces, `!` or `;` inside it.",
  },
  "unclosed-parenthesis-in-layer-property": {
    severity: "error",
    text: "`\"{{value}}\"` has a parenthesis left open.",
  },
  "invalid-transform": {
    severity: "error",
    text: "`\"{{value}}\"` is not a transform list. Write 2D functions such as `\"rotate(2deg) translate(1px, 2px)\"`.",
  },
  "transform-in-three-dimensions": {
    severity: "error",
    text: "3D transforms are not supported. Use 2D functions such as `translate()`, `rotate()`, `scale()`, `skew()` or `matrix()`.",
  },
  "unknown-transform-function": {
    severity: "error",
    text: "`{{function}}()` is not a 2D transform function. Use `translate()`, `translateX()`, `translateY()`, `scale()`, `scaleX()`, `scaleY()`, `rotate()`, `skew()`, `skewX()`, `skewY()` and `matrix()`.",
  },
  "invalid-transform-arguments": {
    severity: "error",
    text: "`{{call}}` takes {{forms}}, with lengths in `px` or percentages of the layer's own box, angles in `deg`, `rad`, `grad` or `turn`, separated by commas.",
  },
  "transform-origin-in-three-dimensions": {
    severity: "error",
    text: "Only a 2D `transform_origin` is supported: write at most two values, such as `\"left top\"` or `\"50% 0\"`.",
  },
  "invalid-transform-origin": {
    severity: "error",
    text: "`transform_origin` is one or two positions: `\"left\"`, `\"center\"`, `\"right\"`, `\"top\"`, `\"bottom\"`, a length in `px`, a percentage of the layer's own box, or a `calc()` of them.",
  },
  "reversed-transform-origin": {
    severity: "error",
    text: "`transform_origin` names a horizontal position, then a vertical one, such as `\"left top\"` or `\"25% 0\"`.",
  },
  "rotate-in-three-dimensions": {
    severity: "error",
    text: "Only 2D rotation is supported: write one angle, such as `\"5deg\"`.",
  },
  "invalid-rotate": {
    severity: "error",
    text: "`rotate` is an angle, such as `\"5deg\"`, `\"-0.1turn\"` or `0`.",
  },
  "layer-property-in-three-dimensions": {
    severity: "error",
    text: "Only 2D `{{property}}` is supported: write at most two values (`x y`).",
  },
  "invalid-translate": {
    severity: "error",
    text: "`translate` is one or two lengths, `x y`: lengths in `px`, percentages of the layer's own box or a `calc()` of them, such as `\"0 8px\"`. A bare number other than `0` needs `px`.",
  },
  "invalid-scale": {
    severity: "error",
    text: "`scale` is one or two factors, `x y`: numbers or percentages, such as `1.1` or `\"100% 90%\"`.",
  },
});
