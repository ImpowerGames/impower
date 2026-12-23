import type { ViewVerb } from "@impower/sparkdown/language/sparkdown.view-verbs";

export const VIEW_CONTROL_DESCRIPTIONS: Record<ViewVerb, string> = {
  open: "Shows the view on screen, with its enter transition if one is named.",
  close: "Takes the view off screen, with its exit transition if one is named.",
  navigate:
    "Switches the screen to the view after `to`, closing the other views open in that screen.",
  clear:
    "Removes every entry from the view's streams, or clears the textstream page; the line it is on starts afresh.",
};
