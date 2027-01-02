import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "hidden-look-option": {
    severity: "warning",
    text: "`{{morph}}` plays on this look and rests its `{{group}}` on `{{rest}}`, so `{{group}}.{{choice}}` does not show. Add `{{group}}.{{choice}}` to `{{morph}}`'s `unless` to keep `{{morph}}` off looks that choose it, or route those looks to a morph that rests on it with that morph's `when`.",
  },
  "circular-filteredimage-chain": {
    severity: "error",
    text: "Circular `filteredimage` chain: {{chain}}. A chain must end at an `image` or a `layeredimage`.",
  },
});
