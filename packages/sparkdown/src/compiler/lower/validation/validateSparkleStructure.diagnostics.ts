import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unclosed-layout-block": {
    severity: "error",
    text: "This block is missing its closing `}`. Without it, every line up to the next line that starts with `end`, `else`, `elseif` or `case`, the next `scene` or `branch`, or the end of the file is read as part of this block.",
  },
  "stray-element-line": {
    severity: "error",
    text: "There is no element for this line to continue. A line that starts with `.`, `#`, `@` or a quote adds to the element just before it, and an `if`, `for` or `match` block, or the element's `{ … }` block ends that element.",
  },
  "unclosed-layout-control": {
    severity: "error",
    text: "This `{{keyword}}` block is missing its closing `end` keyword. Without it, the lines below it are read as part of this `{{keyword}}` block, up to the `}` of the block around it, the next `scene` or `branch`, or the end of the file.",
  },
  "unclosed-layout-loop": {
    severity: "error",
    text: "This `for` loop is missing its closing `end` keyword. Without it, the lines below it are read as part of this `for` loop, up to the `}` of the block around it, the next `scene` or `branch`, or the end of the file.",
  },
});
