import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "ignored-slot-class": {
    severity: "warning",
    text: "A `slot` takes a name and nothing else, as in `slot footer`, so this class is ignored.",
  },
  "ignored-slot-prop": {
    severity: "warning",
    text: "A `slot` takes a name and nothing else, as in `slot footer`, so this prop is ignored.",
  },
  "ignored-slot-event": {
    severity: "warning",
    text: "A `slot` takes a name and nothing else, as in `slot footer`, so this event is ignored.",
  },
  "ignored-slot-text": {
    severity: "warning",
    text: "A `slot` takes a name and nothing else, as in `slot footer`, so this text is ignored.",
  },
  "ignored-slot-values": {
    severity: "warning",
    text: "A `slot` takes a name and nothing else, as in `slot footer`, so this list of values is ignored.",
  },
  "ignored-slot-block": {
    severity: "warning",
    text: "A `slot` takes a name and nothing else, as in `slot footer`, so this block is ignored.",
  },
  "ignored-layout-slot-class": {
    severity: "warning",
    text: "A `slot` in a layout takes its list and nothing else, as in `slot { home | settings }`, so this class is ignored.",
  },
  "ignored-layout-slot-prop": {
    severity: "warning",
    text: "A `slot` in a layout takes its list and nothing else, as in `slot { home | settings }`, so this prop is ignored.",
  },
  "ignored-layout-slot-event": {
    severity: "warning",
    text: "A `slot` in a layout takes its list and nothing else, as in `slot { home | settings }`, so this event is ignored.",
  },
  "ignored-layout-slot-text": {
    severity: "warning",
    text: "A `slot` in a layout takes its list and nothing else, as in `slot { home | settings }`, so this text is ignored.",
  },
  "ignored-layout-slot-values": {
    severity: "warning",
    text: "A `slot` in a layout takes its list and nothing else, as in `slot { home | settings }`, so this list of values is ignored.",
  },
  "ignored-layout-slot-block": {
    severity: "warning",
    text: "A `slot` in a layout takes its list and nothing else, as in `slot { home | settings }`, so this block is ignored.",
  },
  "ignored-fill-class": {
    severity: "warning",
    text: "A `fill` takes a name and its `{ … }` block and nothing else, as in `fill footer { … }`, so this class is ignored.",
  },
  "ignored-fill-prop": {
    severity: "warning",
    text: "A `fill` takes a name and its `{ … }` block and nothing else, as in `fill footer { … }`, so this prop is ignored.",
  },
  "ignored-fill-event": {
    severity: "warning",
    text: "A `fill` takes a name and its `{ … }` block and nothing else, as in `fill footer { … }`, so this event is ignored.",
  },
  "ignored-fill-text": {
    severity: "warning",
    text: "A `fill` takes a name and its `{ … }` block and nothing else, as in `fill footer { … }`, so this text is ignored.",
  },
  "ignored-fill-values": {
    severity: "warning",
    text: "A `fill` takes a name and its `{ … }` block and nothing else, as in `fill footer { … }`, so this list of values is ignored.",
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
