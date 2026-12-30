import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "at-rule-query-list": {
    severity: "warning",
    text: "`@{{state}}` lists queries with a comma beside a selector or state, so this block never applies.\n> Nest the blocks, as in `(@{{state}} (…), (…)) { (@hovered) { … } }`, or write each query as its own key",
  },
  "at-rule-list": {
    severity: "warning",
    text: "`@{{state}}` is not on every selector of this comma list, so this block never applies.\n> Write each selector of the list as its own key",
  },
  "at-rule-escape": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before `{{character}}`, which a block header does not read as an escape, so this block never applies.\n> Nest the blocks, as in `(@{{state}} …) { (@hovered) { … } }`, or write the key without that backslash",
  },
  "at-rule-escape-at-key-end": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash at the end of the key, which a block header does not read as an escape, so this block never applies.\n> Nest the blocks, as in `(@{{state}} …) { (@hovered) { … } }`, or write the key without that backslash",
  },
  "at-rule-escape-before-space": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a space, which a block header does not read as an escape, so this block never applies.\n> Nest the blocks, as in `(@{{state}} …) { (@hovered) { … } }`, or write the key without that backslash",
  },
  "at-rule-escape-before-tab": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a tab, which a block header does not read as an escape, so this block never applies.\n> Nest the blocks, as in `(@{{state}} …) { (@hovered) { … } }`, or write the key without that backslash",
  },
  "at-rule-escape-before-line-break": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a line break, which a block header does not read as an escape, so this block never applies.\n> Nest the blocks, as in `(@{{state}} …) { (@hovered) { … } }`, or write the key without that backslash",
  },
  "at-rule-escape-before-form-feed": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a form feed, which a block header does not read as an escape, so this block never applies.\n> Nest the blocks, as in `(@{{state}} …) { (@hovered) { … } }`, or write the key without that backslash",
  },
  "at-rule-query-list-in-preview": {
    severity: "warning",
    text: "`@{{state}}` lists queries with a comma beside a selector or state, so the screen preview drops this block.\n> Nest the blocks, as in `(@{{state}} (…), (…)) { (@hovered) { … } }`, or write each query as its own key",
  },
  "at-rule-list-in-preview": {
    severity: "warning",
    text: "`@{{state}}` is not on every selector of this comma list, so the screen preview drops this block.\n> Write each selector of the list as its own key",
  },
  "at-rule-escape-in-preview": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before `{{character}}`, which a block header does not read as an escape, so the screen preview drops this block.\n> Nest the blocks, as in `(@{{state}} …) { (@hovered) { … } }`, or write the key without that backslash",
  },
  "at-rule-escape-at-key-end-in-preview": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash at the end of the key, which a block header does not read as an escape, so the screen preview drops this block.\n> Nest the blocks, as in `(@{{state}} …) { (@hovered) { … } }`, or write the key without that backslash",
  },
  "at-rule-escape-before-space-in-preview": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a space, which a block header does not read as an escape, so the screen preview drops this block.\n> Nest the blocks, as in `(@{{state}} …) { (@hovered) { … } }`, or write the key without that backslash",
  },
  "at-rule-escape-before-tab-in-preview": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a tab, which a block header does not read as an escape, so the screen preview drops this block.\n> Nest the blocks, as in `(@{{state}} …) { (@hovered) { … } }`, or write the key without that backslash",
  },
  "at-rule-escape-before-line-break-in-preview": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a line break, which a block header does not read as an escape, so the screen preview drops this block.\n> Nest the blocks, as in `(@{{state}} …) { (@hovered) { … } }`, or write the key without that backslash",
  },
  "at-rule-escape-before-form-feed-in-preview": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a form feed, which a block header does not read as an escape, so the screen preview drops this block.\n> Nest the blocks, as in `(@{{state}} …) { (@hovered) { … } }`, or write the key without that backslash",
  },
});
