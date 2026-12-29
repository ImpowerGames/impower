import { type STREAM_PROPS, type StreamPropName } from "@impower/sparkdown/src/compiler/syntax";

type StreamPropValues = {
  [K in StreamPropName as (typeof STREAM_PROPS)[K]["values"] extends readonly string[] ? K : never]: Readonly<
    Record<Extract<(typeof STREAM_PROPS)[K]["values"], readonly string[]>[number], string>
  >;
};

export const STREAM_PROP_DOCS: Readonly<Record<StreamPropName | "clear", string>> = {
  advance:
    "Whether each line waits for a click or follows the one before it. `click`, the built-in value, waits at each line. With `auto`, each line follows the one before it, and the stream waits for a click at the last line before the story leaves it and at any line that ends with `>`.",
  pause:
    "With `#advance=auto`, how long after a line finishes typing the next one starts, as a time such as `0.6s` or `600ms`. The built-in value is `0.4s`.",
  replace:
    "With `#replace=run`, each new run replaces the entries of the runs before it: the leaving entries play their `@hide` while the carried ones move to their new place and the next line's entry arrives. With `#swap=wait`, the new page comes once the old entries are gone. Without `#replace`, the stream adds to what it holds. A run is every line the stream shows from one point where the story waits for the player to the next.",
  carry:
    "How many of the newest entries stay through a replace and through `[[clear NAME]]`, as a count such as `1`. A kept entry is `@carried`. The built-in value is `0`.",
  stack:
    "`top`, the built-in value, fills the stream from its top. With `bottom`, each line arrives at the bottom of the stream and the entries before it move up.",
  clear:
    "With `#clear`, the stream empties when the story shows a line it has no template for, and at a beat with no words. Without it, the stream keeps its entries until `[[clear NAME]]`, `[[close NAME]]` or a replace. A value in `{ }`, such as `#clear={flag}`, is read when that line shows: `true` empties the stream, and `false` or nil keeps its entries.",
};

export const STREAM_PROP_VALUE_DOCS: StreamPropValues = {
  advance: {
    click: "Each line waits for a click. The built-in value.",
    auto: "Each line follows the one before it, and the stream waits for a click at the last line before the story leaves it and at any line that ends with `>`.",
  },
  replace: {
    run: "Each new run replaces the entries of the runs before it: the leaving entries play their `@hide` while the carried ones move to their new place and the next line's entry arrives. With `#swap=wait`, the new page comes once the old entries are gone.",
  },
  stack: {
    top: "Lines fill the stream from its top. The built-in value.",
    bottom: "Each line arrives at the bottom of the stream and the entries before it move up.",
  },
};
