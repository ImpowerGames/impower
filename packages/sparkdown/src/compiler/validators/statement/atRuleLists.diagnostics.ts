import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "at-rule-query-list": {
    severity: "warning",
    text: "`@{{state}}` lists queries with a comma beside a selector or state, so this block never applies.\nNest the blocks, or write each query as its own key.",
    example: "(@{{state}} (…), (…)) { (@hovered) { … } }",
  },
  "at-rule-list": {
    severity: "warning",
    text: "`@{{state}}` is not on every selector of this comma list, so this block never applies.\nWrite each selector of the list as its own key.",
  },
  "at-rule-escape": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before `{{character}}`, which a block header does not read as an escape, so this block never applies.\nNest the blocks, or write the key without that backslash.",
    example: "(@{{state}} …) { (@hovered) { … } }",
  },
  "at-rule-escape-at-key-end": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash at the end of the key, which a block header does not read as an escape, so this block never applies.\nNest the blocks, or write the key without that backslash.",
    example: "(@{{state}} …) { (@hovered) { … } }",
  },
  "at-rule-escape-before-space": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a space, which a block header does not read as an escape, so this block never applies.\nNest the blocks, or write the key without that backslash.",
    example: "(@{{state}} …) { (@hovered) { … } }",
  },
  "at-rule-escape-before-tab": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a tab, which a block header does not read as an escape, so this block never applies.\nNest the blocks, or write the key without that backslash.",
    example: "(@{{state}} …) { (@hovered) { … } }",
  },
  "at-rule-escape-before-line-break": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a line break, which a block header does not read as an escape, so this block never applies.\nNest the blocks, or write the key without that backslash.",
    example: "(@{{state}} …) { (@hovered) { … } }",
  },
  "at-rule-escape-before-form-feed": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a form feed, which a block header does not read as an escape, so this block never applies.\nNest the blocks, or write the key without that backslash.",
    example: "(@{{state}} …) { (@hovered) { … } }",
  },
  "at-rule-query-list-in-preview": {
    severity: "warning",
    text: "`@{{state}}` lists queries with a comma beside a selector or state, so the screen preview drops this block.\nNest the blocks, or write each query as its own key.",
    example: "(@{{state}} (…), (…)) { (@hovered) { … } }",
  },
  "at-rule-list-in-preview": {
    severity: "warning",
    text: "`@{{state}}` is not on every selector of this comma list, so the screen preview drops this block.\nWrite each selector of the list as its own key.",
  },
  "at-rule-escape-in-preview": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before `{{character}}`, which a block header does not read as an escape, so the screen preview drops this block.\nNest the blocks, or write the key without that backslash.",
    example: "(@{{state}} …) { (@hovered) { … } }",
  },
  "at-rule-escape-at-key-end-in-preview": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash at the end of the key, which a block header does not read as an escape, so the screen preview drops this block.\nNest the blocks, or write the key without that backslash.",
    example: "(@{{state}} …) { (@hovered) { … } }",
  },
  "at-rule-escape-before-space-in-preview": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a space, which a block header does not read as an escape, so the screen preview drops this block.\nNest the blocks, or write the key without that backslash.",
    example: "(@{{state}} …) { (@hovered) { … } }",
  },
  "at-rule-escape-before-tab-in-preview": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a tab, which a block header does not read as an escape, so the screen preview drops this block.\nNest the blocks, or write the key without that backslash.",
    example: "(@{{state}} …) { (@hovered) { … } }",
  },
  "at-rule-escape-before-line-break-in-preview": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a line break, which a block header does not read as an escape, so the screen preview drops this block.\nNest the blocks, or write the key without that backslash.",
    example: "(@{{state}} …) { (@hovered) { … } }",
  },
  "at-rule-escape-before-form-feed-in-preview": {
    severity: "warning",
    text: "`@{{state}}` sits beside a selector or state in a key with a backslash before a form feed, which a block header does not read as an escape, so the screen preview drops this block.\nNest the blocks, or write the key without that backslash.",
    example: "(@{{state}} …) { (@hovered) { … } }",
  },
});
