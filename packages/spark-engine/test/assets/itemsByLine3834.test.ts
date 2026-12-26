import { type SceneBeat } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import { assetItemKey, type AssetItem } from "../../src/game/modules/assets/types/AssetItem";
import { showsText } from "../../src/game/modules/assets/utils/loadingBeats";
import { itemsByLine } from "../../src/game/modules/assets/utils/itemsByLine";

const itemsOf = (beats: readonly SceneBeat[]): AssetItem[] => [
  ...beats.flatMap((b) => b.image ?? []).map((src): AssetItem => ({ kind: "image", src })),
  ...beats
    .flatMap((b) => b.audio ?? [])
    .map((key): AssetItem => ({ kind: "audio", params: { key, src: `/${key}` } as any })),
];

let address = 0;
const beat = (parts: Partial<SceneBeat>): SceneBeat =>
  ({ address: ++address, ...parts }) as SceneBeat;

const lined = (batches: SceneBeat[][]) => {
  let line = 1;
  return batches.map((beats) =>
    beats.map((beat) => ({ beat, line: showsText(beat) ? line++ : line })),
  );
};

const listed = (...batches: SceneBeat[][]) =>
  itemsByLine(lined(batches), itemsOf).map(({ items, lines }) =>
    items.map((item, i) => `${assetItemKey(item)}@${lines[i]}`),
  );

describe("itemsByLine", () => {
  it("names a file's line, its directives counted with the text they show with", () => {
    expect(
      listed([
        beat({ image: ["room"] }),
        beat({ audio: ["theme"], text: true }),
        beat({ text: true }),
        beat({ text: true }),
        beat({ image: ["hall"] }),
        beat({ audio: ["bell"] }),
        beat({ text: true }),
        beat({ audio: ["rain"], text: true }),
      ]),
    ).toEqual([["room@1", "hall@4", "theme@1", "bell@4", "rain@5"]]);
  });

  it("names the nearest line's sounds when no line ahead shows a picture", () => {
    expect(
      listed([], [beat({ text: true }), beat({ audio: ["one", "two"], text: true }), beat({ audio: ["three"], text: true })]),
    ).toEqual([[], ["one@2", "two@2", "three@3"]]);
  });

  it("keeps counting from one batch to the next, and lists a file once per batch at its nearest line", () => {
    expect(
      listed(
        [beat({ image: ["a"], text: true })],
        [beat({ image: ["b"], text: true }), beat({ image: ["a"], text: true }), beat({ image: ["b"] })],
        [beat({ image: ["c"], text: true })],
      ),
    ).toEqual([["a@1"], ["b@2", "a@3"], ["c@4"]]);
  });
});
