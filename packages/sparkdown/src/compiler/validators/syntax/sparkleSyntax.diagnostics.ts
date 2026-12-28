import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unread-layout-line": {
    severity: "error",
    text: "A line in a layout or component is an element or a control block: write the element's content after its name (`image \"black\"`), a prop on its head (`stage #color=white`) and its children in a block (`stage { … }`).",
  },
  "stray-slashes": {
    severity: "error",
    text: "`//` is not read here. Start a comment with `--`, or put a value to compute in `{ }`, such as `#child_gap={n // 2}`.",
  },
  "clear-beside-element": {
    severity: "warning",
    text: "`clear` here starts a second element named `clear`, so `{{element}}` keeps its content after its line\n> Write `{{element}} #clear` to empty `{{element}}` after its line, or put a `;` between two elements on one line",
  },
  "unknown-prop": {
    severity: "warning",
    text: "Unrecognized prop `#{{prop}}` — not a known style property, so it has no effect\n> Sparkle props are style property names (`background_color`, `gap`, `padding`) or short aliases; use `#__{{variable}}` for a custom CSS variable",
  },
  "unknown-event": {
    severity: "warning",
    text: "Unrecognized event `@{{event}}` — Sparkle dispatches a fixed set of events, so this handler never fires\n> e.g. `@click`, `@input`, `@change`, `@keydown`",
  },
  "unknown-rich-text-tag": {
    severity: "warning",
    text: "Unrecognized rich text tag `<{{tag}}>` — not a known inline tag, so it renders literally instead of styling anything\n> Styling tags are `<b>`, `<i>`, `<u>`, `<s>`, `<sub>`, `<sup>`, `<mark=…>`, `<color=…>`, `<size=…>`; wrap text in `<noparse>…</noparse>` to keep angle brackets literal",
  },
  "unclosed-prop-value": {
    severity: "error",
    text: "This prop's value is missing its closing `}`. Without it, the value runs to the next line that starts with `end`, `else`, `elseif` or `case`, the next `scene` or `branch`, or the end of the file.",
  },
  "empty-prop-value": {
    severity: "error",
    text: "This prop's braces hold no expression; write its value between `{` and `}`.",
  },
  "bound-image-prop": {
    severity: "warning",
    text: "`image` takes a written picture, not a bound value.",
  },
  "options-on-background-image": {
    severity: "warning",
    text: "A background image is drawn still and takes no options. Set `image` to choose a layered picture's options.",
  },
  "negative-image-slice": {
    severity: "warning",
    text: "`image_slice` values cannot be negative (`{{value}}`)\n> e.g. `image_slice = \"13.5 0 6.5 0\"`, `image_slice = \"30% 0 15% 0\"`, or `image_slice = \"none\"`",
  },
  "too-many-image-slices": {
    severity: "warning",
    text: "`image_slice` takes at most 4 space-separated values (`top right bottom left`)\n> e.g. `image_slice = \"13.5 0 6.5 0\"` or `image_slice = \"16\"`",
  },
  "unsupported-image-slice-unit": {
    severity: "warning",
    text: "`image_slice` does not support the unit in `{{value}}`; use unitless numbers (`viewBox` units or image pixels) or `%`\n> e.g. `image_slice = \"13.5 0 6.5 0\"` or `image_slice = \"30% 0 15% 0\"`",
  },
  "unquoted-image-slices": {
    severity: "warning",
    text: "Multi-value inline `image_slice` must be quoted (`#image_slice=\"{{value}}\"`); unquoted trailing values are ignored",
  },
  "invalid-image-slice": {
    severity: "warning",
    text: "Invalid `image_slice` value `{{value}}`; expected `none` or 1 to 4 non-negative numbers or percentages\n> e.g. `image_slice = \"13.5 0 6.5 0\"`, `image_slice = \"16\"`, or `image_slice = \"none\"`",
  },
  "unread-image-slice": {
    severity: "warning",
    text: "Invalid `image_slice` value; expected `none` or 1 to 4 non-negative numbers or percentages\n> e.g. `image_slice = \"13.5 0 6.5 0\"`, `image_slice = \"16\"`, or `image_slice = \"none\"`",
  },
});
