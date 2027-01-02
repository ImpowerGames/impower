import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "amend-target": {
    severity: "warning",
    text: "`{{name}}` is not a known {{kind}}.",
  },
  "amend-target-with-match": {
    severity: "warning",
    text: "`{{name}}` is not a known {{kind}}. You may have meant `{{match}}`.",
  },
  "element-as-override-kind": {
    severity: "warning",
    text: "`{{name}}` is a {{element}}, and a {{element}} can't be merged. Use `replace {{element}} {{name}} { … }`.",
  },
  "element-as-replace-kind": {
    severity: "warning",
    text: "`{{name}}` is a {{element}}. Write `replace {{element}} {{name}} { … }`.",
  },
  "unknown-override-kind": {
    severity: "warning",
    text: "`{{kind}}` is not a known kind of definition.",
  },
  "unknown-override-kind-with-match": {
    severity: "warning",
    text: "`{{kind}}` is not a known kind of definition. You may have meant `{{match}}`.",
  },
  "unknown-replace-kind": {
    severity: "warning",
    text: "`{{kind}}` is not a known kind of definition. `replace` takes a definition, as `replace KIND.NAME { … }`, or a layout, as `replace layout NAME { … }`.",
  },
  "unknown-replace-kind-with-match": {
    severity: "warning",
    text: "`{{kind}}` is not a known kind of definition. You may have meant `{{match}}`. `replace` takes a definition, as `replace KIND.NAME { … }`, or a layout, as `replace layout NAME { … }`.",
  },
  "amend-header": {
    severity: "warning",
    text: "`replace` takes one definition, not a whole kind. Write `replace {{kind}}.NAME { … }`, or change the defaults of every {{kind}} with `override {{kind}} { … }`.",
  },
  "amend-parent": {
    severity: "warning",
    text: "`as {{parent}}` does nothing here: `{{mode}}` keeps the parent `{{kind}}.{{name}}` was defined with.",
  },
});
