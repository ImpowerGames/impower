import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "keyframes-mixed": {
    severity: "error",
    text: "Keyframe positions and list entries cannot be mixed in one `keyframes { … }` block. Write every keyframe as a position or every keyframe as a `{ … }` entry with an `offset`.",
    example: "keyframes { (from) { … }; (40%) { … }; (to) { … } }",
  },
  "ignored-list-field": {
    severity: "warning",
    text: "`{{field}}` is ignored here. A `{{list}}` list holds only `{ … }` items.",
  },
  "ignored-field-in-unnamed-list": {
    severity: "warning",
    text: "`{{field}}` is ignored here. A list holds only `{ … }` items.",
  },
  "ignored-field-beside-positions": {
    severity: "warning",
    text: "`{{field}}` is ignored here. A `keyframes` block with positions holds only positions.",
    example: "(from) { … }",
  },
  "keyframe-position-out-of-range": {
    severity: "error",
    text: "Keyframe position `({{position}})` must be between 0% and 100%.",
  },
  "duplicate-keyframe-position": {
    severity: "error",
    text: "Duplicate keyframe position `({{position}})`. Each position may appear once in a `keyframes { … }` block (`(from)` is 0% and `(to)` is 100%).",
  },
});
