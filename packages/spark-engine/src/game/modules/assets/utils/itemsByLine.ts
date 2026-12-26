import { assetItemKey, type AssetItem } from "../types/AssetItem";
import { type LineBeat } from "./loadingBeats";
import { type LinedBeat } from "./predictedBeats";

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

export function itemsByLine<Beat extends LineBeat>(
  batches: readonly (readonly LinedBeat<Beat>[])[],
  itemsOf: (beats: readonly Beat[]) => AssetItem[],
): LinedItems[] {
  return batches.map((beats) => {
    const listed = new Map<string, { item: AssetItem; line: number }>();
    let from = 0;
    beats.forEach(({ line }, index) => {
      if (beats[index + 1]?.line === line) {
        return;
      }
      for (const item of itemsOf(beats.slice(from, index + 1).map(({ beat }) => beat))) {
        const key = assetItemKey(item);
        const known = listed.get(key);
        if (!known) {
          listed.set(key, { item, line });
          continue;
        }
        known.line = Math.min(known.line, line);
        if (isLayer(item)) {
          known.item = item;
        }
      }
      from = index + 1;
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
