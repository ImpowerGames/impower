import type { Ending } from "@impower/sparkdown/src/vm";

export const endingStatusText = (ending: Ending): string =>
  ending === "fin"
    ? "End of story"
    : ending === "error"
      ? "Stopped by an error"
      : "Story ran out";
