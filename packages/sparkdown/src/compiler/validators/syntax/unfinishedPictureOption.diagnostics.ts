import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unfinished-picture-option": {
    severity: "error",
    text: "Expected a picture option after `{{mark}}`.",
  },
  "second-dot-in-picture-option": {
    severity: "error",
    text: "The picture option `{{option}}` takes no second `.`. Another option starts with `:`.",
  },
});
