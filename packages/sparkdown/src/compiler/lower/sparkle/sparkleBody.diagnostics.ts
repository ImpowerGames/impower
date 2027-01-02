import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "ignored-slot-class": {
    severity: "warning",
    text: "A `slot` takes a name and nothing else, so this class is ignored.",
    example: "slot footer",
  },
  "ignored-slot-prop": {
    severity: "warning",
    text: "A `slot` takes a name and nothing else, so this prop is ignored.",
    example: "slot footer",
  },
  "ignored-slot-event": {
    severity: "warning",
    text: "A `slot` takes a name and nothing else, so this event is ignored.",
    example: "slot footer",
  },
  "ignored-slot-text": {
    severity: "warning",
    text: "A `slot` takes a name and nothing else, so this text is ignored.",
    example: "slot footer",
  },
  "ignored-slot-values": {
    severity: "warning",
    text: "A `slot` takes a name and nothing else, so this list of values is ignored.",
    example: "slot footer",
  },
  "ignored-slot-block": {
    severity: "warning",
    text: "A `slot` takes a name and nothing else, so this block is ignored.",
    example: "slot footer",
  },
  "ignored-layout-slot-class": {
    severity: "warning",
    text: "A `slot` in a layout takes its list and nothing else, so this class is ignored.",
    example: "slot { home | settings }",
  },
  "ignored-layout-slot-prop": {
    severity: "warning",
    text: "A `slot` in a layout takes its list and nothing else, so this prop is ignored.",
    example: "slot { home | settings }",
  },
  "ignored-layout-slot-event": {
    severity: "warning",
    text: "A `slot` in a layout takes its list and nothing else, so this event is ignored.",
    example: "slot { home | settings }",
  },
  "ignored-layout-slot-text": {
    severity: "warning",
    text: "A `slot` in a layout takes its list and nothing else, so this text is ignored.",
    example: "slot { home | settings }",
  },
  "ignored-layout-slot-values": {
    severity: "warning",
    text: "A `slot` in a layout takes its list and nothing else, so this list of values is ignored.",
    example: "slot { home | settings }",
  },
  "ignored-layout-slot-block": {
    severity: "warning",
    text: "A `slot` in a layout takes its list and nothing else, so this block is ignored.",
    example: "slot { home | settings }",
  },
  "ignored-fill-class": {
    severity: "warning",
    text: "A `fill` takes a name and its `{ … }` block and nothing else, so this class is ignored.",
    example: "fill footer { … }",
  },
  "ignored-fill-prop": {
    severity: "warning",
    text: "A `fill` takes a name and its `{ … }` block and nothing else, so this prop is ignored.",
    example: "fill footer { … }",
  },
  "ignored-fill-event": {
    severity: "warning",
    text: "A `fill` takes a name and its `{ … }` block and nothing else, so this event is ignored.",
    example: "fill footer { … }",
  },
  "ignored-fill-text": {
    severity: "warning",
    text: "A `fill` takes a name and its `{ … }` block and nothing else, so this text is ignored.",
    example: "fill footer { … }",
  },
  "ignored-fill-values": {
    severity: "warning",
    text: "A `fill` takes a name and its `{ … }` block and nothing else, so this list of values is ignored.",
    example: "fill footer { … }",
  },
  "ignored-stream-text": {
    severity: "warning",
    text: "A stream shows the lines that go to it, so text written on the stream itself is ignored.",
  },
  "ignored-cast-text": {
    severity: "warning",
    text: "A cast shows the pictures and names that go to it, so text written on the cast itself is ignored.",
  },
  "ignored-entry": {
    severity: "warning",
    text: "A {{element}} makes its entries from the `template` elements written directly inside it, so this `{{word}}` is ignored.",
  },
  "template-outside-stream": {
    severity: "warning",
    text: "A `template` makes entries only when it is written directly inside a `stream` or a `cast`, so this one is ignored.",
  },
  "ignored-stream-clear": {
    severity: "warning",
    text: "A stream entry keeps its content for as long as the entry stays, so `#clear` has no effect inside a stream.",
  },
});
