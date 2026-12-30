import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "directive-in-property-text": {
    severity: "error",
    text: "Property story text cannot hold a directive; write it on the line that shows the text.",
  },
  "missing-type-after-operator": {
    severity: "error",
    text: "Expected a type after `{{operator}}`.",
  },
  "missing-type-after-open-mark": {
    severity: "error",
    text: "Expected a type after `...:`, as in `...: number`.",
  },
  "valued-open-mark": {
    severity: "error",
    text: "`...` takes no value: it lets any property be added here. Write the property itself, as in `key = value`.",
  },
  "unset-block-field": {
    severity: "error",
    text: "Nothing is set here, because `{{key}}` holds a block. Write `{{key}} { … }`.",
  },
  "unset-field-with-word": {
    severity: "error",
    text: "Nothing is set here. Write `{{field}}` to give it a value, or `{{key}} = {{word}}` if `{{word}}` is the value.",
  },
  "unset-field-with-type": {
    severity: "error",
    text: "Nothing is set here. Write `{{field}}`.",
  },
  "unread-define-line": {
    severity: "error",
    text: "Expected a field here: `key = value`, `key { … }` or `(key) { … }`.",
  },
  "ignored-statement": {
    severity: "warning",
    text: "Expected a field here: `key = value`, `key { … }` or `(key) { … }`.",
  },
  "ignored-method-of-other-table": {
    severity: "warning",
    text: "Nothing is set here, because a method is named on its own. Write `function {{method}}(…)`.",
  },
  "ignored-dotted-declaration": {
    severity: "warning",
    text: "Nothing is set here. To add `{{key}}`, write `declare {{field}}`.",
  },
  "ignored-dotted-field": {
    severity: "warning",
    text: "Nothing is set here, because a property's name cannot hold a `.`. Write `{{field}}`.",
  },
  "split-field": {
    severity: "error",
    text: "Nothing is set here, because the `{{opener}}` is on a later line. Write `{{field}}` with the `{{opener}}` on the line of its key.",
  },
  "ignored-split-field": {
    severity: "warning",
    text: "Nothing is set here, because the `{{opener}}` is on a later line. Write `{{field}}` with the `{{opener}}` on the line of its key.",
  },
  "split-unknown-field": {
    severity: "error",
    text: "Nothing is set here, because the `{{opener}}` is on a later line. A key and its `{{opener}}` go on one line.",
  },
  "unassigned-unknown-field": {
    severity: "error",
    text: "Nothing is set here, because `{{key}}` has neither an `=` nor a `{ … }` after it.",
  },
  "unassigned-unknown-field-or-entries": {
    severity: "error",
    text: "Nothing is set here, because `{{key}}` has neither an `=` nor a `{ … }` after it. If these are two list entries, put `,` between them.",
  },
  "unassigned-field": {
    severity: "error",
    text: "Nothing is set here, because the `=` after `{{key}}` is missing. Write `{{key}} = …`.",
  },
  "ignored-unassigned-field": {
    severity: "warning",
    text: "Nothing is set here, because the `=` after `{{key}}` is missing. Write `{{key}} = …`.",
  },
  "unassigned-field-or-entries": {
    severity: "error",
    text: "Nothing is set here, because the `=` after `{{key}}` is missing. Write `{{key}} = …`, or put `,` between two list entries.",
  },
  "compound-field-assignment": {
    severity: "error",
    text: "Nothing is set here, because only `=` sets a property. Write `{{key}} = …`.",
  },
});
