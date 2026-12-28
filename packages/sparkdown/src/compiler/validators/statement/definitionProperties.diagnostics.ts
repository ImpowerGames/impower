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
    text: "Cannot add property `{{property}}` to {{owner}}. Did you mean `{{match}}`? To add it on purpose, write `declare {{declaration}}`.",
  },
  "unknown-property-with-matches": {
    severity: "warning",
    text: "Cannot add property `{{property}}` to {{owner}}. Did you mean one of {{matches}}? To add it on purpose, write `declare {{declaration}}`.",
  },
  "unknown-property-in-table": {
    severity: "warning",
    text: "Cannot add property `{{property}}` to {{owner}}. To add it on purpose, write it in a block instead of a table: `{{block}}`.",
  },
  "unknown-property-in-table-with-match": {
    severity: "warning",
    text: "Cannot add property `{{property}}` to {{owner}}. Did you mean `{{match}}`? To add it on purpose, write it in a block instead of a table: `{{block}}`.",
  },
  "unknown-property-in-table-with-matches": {
    severity: "warning",
    text: "Cannot add property `{{property}}` to {{owner}}. Did you mean one of {{matches}}? To add it on purpose, write it in a block instead of a table: `{{block}}`.",
  },
});
