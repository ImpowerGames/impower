import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "invalid-swap-prop": {
    severity: "warning",
    text: "`#swap` should be `together`, where what arrives starts while the old one leaves, or `wait`, where it starts once the old one is gone.",
  },
  "misplaced-swap-prop": {
    severity: "warning",
    text: "`#swap` only applies to an element whose contents trade places: a `cast`, a `stream`, or an element that directly holds a `slot`, an `if`, a `match`, a `for` or an element with `#clear`.",
  },
});
