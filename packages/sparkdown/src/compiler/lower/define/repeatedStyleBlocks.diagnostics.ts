import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "reordered-style-block": {
    severity: "warning",
    text: "`({{selector}})` is written more than once, and between its blocks `({{selector_between}})` also sets `{{property_between}}`. The blocks are read as one block in the place of the last one, so `{{property}}` from the earlier block is read after that `{{property_between}}`. Write `({{selector}})` as one block to settle which value applies.",
  },
  "style-block-around-property": {
    severity: "warning",
    text: "`({{selector}})` is written more than once, and between its blocks `{{property_between}}` is set outside them. The blocks are read as one block in the place of the last one, so `{{property}}` from the earlier block is read after that `{{property_between}}`. Write `({{selector}})` as one block to settle which value applies.",
  },
});
