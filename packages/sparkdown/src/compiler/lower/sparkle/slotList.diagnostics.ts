import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unlisted-slot": {
    severity: "warning",
    text: "A `slot` in a layout lists the layouts that show in it.",
    example: "slot { home | settings }",
  },
  "second-slot": {
    severity: "warning",
    text: "A layout has one `slot`: list every layout that shows in it there.",
  },
  "slot-list-in-component": {
    severity: "warning",
    text: "A `slot` in a component takes no list: it is filled where the component is used.",
  },
  "unseparated-slot-layouts": {
    severity: "warning",
    text: "Put a `|` between the layouts in a `slot`.",
    example: "slot { home | settings }",
  },
  "empty-slot-entry": {
    severity: "warning",
    text: "This `|` has no layout after it: write a layout's name there, or remove the `|`.",
  },
  "slot-in-managed-layout": {
    severity: "warning",
    text: "`{{layout}}` opens by itself and takes no `slot`.",
  },
  "named-slot-list": {
    severity: "warning",
    text: "A `slot` in a layout takes no name: remove `{{name}}` and keep the list.",
    example: "slot { home | settings }",
  },
  "managed-layout-in-slot": {
    severity: "warning",
    text: "`{{layout}}` opens by itself and cannot be listed in a `slot`.",
  },
});
