import type { Ending } from "@impower/sparkdown/src/vm";
import type { TextInstruction } from "../../../core/types/Instruction";

export const PAGE_SCROLLER = "textstream";

export const PAGE = "page";

export const isPagePlace = (layout: string, name: string): boolean =>
  layout === PAGE_SCROLLER && name.split(" ").includes(PAGE);

export const PAGE_ENTRY_KINDS = [
  "action",
  "dialogue",
  "heading",
  "rule",
  "options",
  "chosen",
  "ending",
] as const;

export type PageEntryKind = (typeof PAGE_ENTRY_KINDS)[number];

export interface PageEntry {
  kind: PageEntryKind;
  scene?: string | null;
  speaker?: string;
  name?: string;
  text?: TextInstruction[];
  shown?: number;
  options?: TextInstruction[][];
  ending?: Ending;
}

export interface PageRecord {
  keep: number;
  entries: PageEntry[];
}

export interface PageState {
  entries: readonly PageEntry[];
  current: number;
  key?: string;
  absorbed?: PageEntry[];
  shown?: number;
  beat?: number;
  ending?: Ending;
}
