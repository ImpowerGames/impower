import { type SceneBeat } from "@impower/sparkdown/src/compiler/types";
import { assetItemKey, type AssetItem } from "../types/AssetItem";
import { showsText } from "./loadingBeats";

export interface LinedItems {
  items: AssetItem[];
  lines: number[];
}

const LISTED_KINDS: readonly (readonly AssetItem["kind"][])[] = [
  ["image", "video"],
  ["font"],
  ["audio"],
];

const isLayer = (item: AssetItem): boolean =>
  item.kind === "image" && item.layer === true;

export function itemsByLine(
  batches: readonly (readonly SceneBeat[])[],
  itemsOf: (beats: readonly SceneBeat[]) => AssetItem[],
): LinedItems[] {
  let line = 0;
  let lineLoads = false;
  return batches.map((beats) => {
    const listed = new Map<string, { item: AssetItem; line: number }>();
    let from = 0;
    beats.forEach((beat, index) => {
      const lineEnds = showsText(beat);
      if (!lineEnds && index < beats.length - 1) {
        return;
      }
      for (const item of itemsOf(beats.slice(from, index + 1))) {
        lineLoads = true;
        const key = assetItemKey(item);
        const known = listed.get(key);
        if (!known) {
          listed.set(key, { item, line });
        } else if (isLayer(item)) {
          known.item = item;
        }
      }
      from = index + 1;
      if (lineEnds && lineLoads) {
        line += 1;
        lineLoads = false;
      }
    });
    const all = [...listed.values()];
    const ordered = LISTED_KINDS.flatMap((kinds) =>
      all.filter(({ item }) => kinds.includes(item.kind)),
    );
    return {
      items: ordered.map(({ item }) => item),
      lines: ordered.map((entry) => entry.line),
    };
  });
}
