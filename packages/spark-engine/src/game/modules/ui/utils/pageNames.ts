import type { PageEntry, PageState } from "../types/PageState";
import { holdsWords } from "./streamTemplate";

const entryNames = ({ kind, name, text, options }: PageEntry): string[] => {
  if (kind === "rule") {
    return [];
  }
  if (kind === "options") {
    return options?.some(holdsWords) ? ["picks", "pick", "text"] : [];
  }
  const held = [...(name ? ["name"] : []), ...(holdsWords(text) ? ["text"] : [])];
  return held.length > 0 ? [kind === "chosen" ? "chosen" : "line", ...held] : [];
};

export const pageNames = (page: PageState | undefined): string[] => [
  ...(page?.entries ?? []).flatMap(entryNames),
  ...(page?.ending ? ["closing"] : []),
];
