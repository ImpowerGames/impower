import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "redundant-declare": {
    severity: "warning",
    text: "Property `{{property}}` is already declared by {{owner}}; remove `declare` to override it.",
  },
  "unknown-property": {
    severity: "warning",
    text: "Cannot add property `{{property}}` to {{owner}}. To add it on purpose, write `declare {{declaration}}`.",
  },
  "unknown-property-with-match": {
    severity: "warning",
    text: "Cannot add property `{{property}}` to {{owner}}. You may have meant `{{match}}`. To add it on purpose, write `declare {{declaration}}`.",
  },
  "unknown-property-with-matches": {
    severity: "warning",
    text: "Cannot add property `{{property}}` to {{owner}}. You may have meant one of {{matches}}. To add it on purpose, write `declare {{declaration}}`.",
  },
  "unknown-property-in-table": {
    severity: "warning",
    text: "Cannot add property `{{property}}` to {{owner}}. To add it on purpose, write it in a block instead of a table: `{{block}}`.",
  },
  "unknown-property-in-table-with-match": {
    severity: "warning",
    text: "Cannot add property `{{property}}` to {{owner}}. You may have meant `{{match}}`. To add it on purpose, write it in a block instead of a table: `{{block}}`.",
  },
  "unknown-property-in-table-with-matches": {
    severity: "warning",
    text: "Cannot add property `{{property}}` to {{owner}}. You may have meant one of {{matches}}. To add it on purpose, write it in a block instead of a table: `{{block}}`.",
  },
  "nil-changes-nothing": {
    severity: "warning",
    text: "`nil` changes nothing here: {{owner}} has no `{{property}}` of its own. Leave this line out.",
  },
  "nil-changes-nothing-inherited": {
    severity: "warning",
    text: "`nil` changes nothing here: {{owner}} has no `{{property}}` of its own. Leave this line out, and {{owner}} keeps the `{{property}}` it inherits from {{source}}.",
  },
  "nil-changes-nothing-inherited-from-kind": {
    severity: "warning",
    text: "`nil` changes nothing here: {{owner}} has no `{{property}}` of its own. Leave this line out, and {{owner}} keeps the `{{property}}` it inherits from the kind `{{kind}}`.",
  },
  "nil-outside-override": {
    severity: "warning",
    text: "`nil` changes nothing here: it only removes a value in an `override`. Leave this line out.",
  },
  "nil-outside-override-inherited": {
    severity: "warning",
    text: "`nil` changes nothing here: it only removes a value in an `override`. Leave this line out, and {{owner}} keeps the `{{property}}` it inherits from {{source}}.",
  },
  "nil-outside-override-inherited-from-kind": {
    severity: "warning",
    text: "`nil` changes nothing here: it only removes a value in an `override`. Leave this line out, and {{owner}} keeps the `{{property}}` it inherits from the kind `{{kind}}`.",
  },
});
