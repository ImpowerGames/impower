import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unused-new-argument": {
    severity: "warning",
    text: "`{{kind}}` has no `init`, so this is not used. `new` takes only a table of its properties here: `new {{kind}} { … }`.",
  },
  "unnamed-new-property": {
    severity: "warning",
    text: "This has no name, so it sets no property of `{{kind}}`. Write the property's name before it: `new {{kind}} { NAME = … }`.",
  },
});
