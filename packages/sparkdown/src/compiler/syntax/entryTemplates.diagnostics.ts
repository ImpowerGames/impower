import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "template-kind": {
    severity: "warning",
    text: "This `template` takes no line, because it names no kind of line and holds nothing that takes one. Name the kind on it, or put a `content` with a `#kind` inside it.",
    example: "template #kind=dialogue { text }",
  },
  "kind-without-template": {
    severity: "error",
    text: "A {{owner}} makes its entries only from `template` elements, so `{{head}}` makes none. Write `{{template}}`.",
  },
  "element-without-template": {
    severity: "warning",
    text: "A {{owner}} makes its entries only from `template` elements, so `{{head}}` makes none. Write `{{template}}`.",
  },
  "component-without-template": {
    severity: "warning",
    text: "A {{owner}} makes its entries only from `template` elements, so `{{head}}` makes none. Put it inside one: `template { {{head}} { … } }`.",
  },
  "prop-outside-stream-template": {
    severity: "warning",
    text: "`#{{prop}}` only applies to a `template` inside a stream.",
  },
  "variant-on-cast-template": {
    severity: "warning",
    text: "`#variant` only applies to a `template` inside a stream. A cast's `template` is chosen by `#speaker` when a character's entry is made, and a style's `#variant=` block still selects the entry by its character's newest line.",
  },
  "stream-prop-on-cast-template": {
    severity: "warning",
    text: "`#{{prop}}` only applies to a `template` inside a stream, so it has no effect on a cast's `template`.",
  },
  "limit-inside-template": {
    severity: "warning",
    text: "`#{{prop}}` limits the lines of an entry only on its `template`, so it limits nothing on an element inside one.",
  },
  "prop-outside-stream": {
    severity: "warning",
    text: "`#{{prop}}` only applies to a `stream`.",
  },
  "invalid-template-add": {
    severity: "warning",
    text: "`#add` should be `after`, where the entry is added when its line ends; without `#add` it is added when its line starts.",
    example: "#add=after",
  },
  "invalid-template-from": {
    severity: "warning",
    text: "`#from` names the element the entry starts level with, by its name or one of its classes.",
    example: "#from=draft",
  },
  "unknown-template-from": {
    severity: "warning",
    text: "No element in `{{layout}}` has the name or class `{{word}}`.",
  },
  "invalid-stream-advance": {
    severity: "warning",
    text: "`#advance` should be `click`, where each line waits for a click, or `auto`, where each line follows the one before it.",
    example: "#advance=auto",
  },
  "invalid-stream-pause": {
    severity: "warning",
    text: "`#pause` should be a time, how long after a line finishes typing the next one starts.",
    example: "#pause=0.6s",
  },
  "invalid-stream-replace": {
    severity: "warning",
    text: "`#replace` should be `run`, where each new run replaces the entries of the runs before it; without `#replace` the stream adds to what it holds.",
    example: "#replace=run",
  },
  "invalid-stream-carry": {
    severity: "warning",
    text: "`#carry` should be a count, how many of the newest entries stay through a replace and through `[[clear NAME]]`.",
    example: "#carry=1",
  },
  "invalid-stream-stack": {
    severity: "warning",
    text: "`#stack` should be `top`, where lines fill the stream from its top, or `bottom`, where each line arrives at the bottom and the entries before it move up.",
    example: "#stack=bottom",
  },
  "invalid-clear-prop": {
    severity: "warning",
    text: "`#clear` should be written with no value, as `#clear=true` or `#clear=false`, or with a value in `{ }`; any other value is ignored.",
    example: "#clear={flag}",
  },
});
