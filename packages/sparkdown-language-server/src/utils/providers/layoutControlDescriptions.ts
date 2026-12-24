import type { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";

export const LAYOUT_CONTROL_DESCRIPTIONS: Record<LayoutVerb, string> = {
  open: "Shows the layout on screen, with its enter transition if one is named. With `to`, as in `[[open menu to settings]]`, shows `settings` inside `menu`, closing the other layouts open there.",
  close: "Takes the layout off screen, with its exit transition if one is named.",
  clear:
    "Removes every entry from the layout's streams, or clears the textstream page; the line it is on starts afresh.",
};
