import { type SceneBeat } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import { assetItemKey, type AssetItem } from "../../src/game/modules/assets/types/AssetItem";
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

const listed = (...batches: SceneBeat[][]) =>
  itemsByLine(batches, itemsOf).map(({ items, lines }) =>
    items.map((item, i) => `${assetItemKey(item)}@${lines[i]}`),
  );

describe("itemsByLine", () => {
  it("counts the lines that load something, a line's directives with the text they show with", () => {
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
    ).toEqual([["room@0", "hall@1", "theme@0", "bell@1", "rain@2"]]);
  });

  it("names the nearest line's sounds when no line ahead shows a picture", () => {
    expect(
      listed([], [beat({ text: true }), beat({ audio: ["one", "two"], text: true }), beat({ audio: ["three"], text: true })]),
    ).toEqual([[], ["one@0", "two@0", "three@1"]]);
  });

  it("keeps counting from one batch to the next, and lists a file once per batch at its nearest line", () => {
    expect(
      listed(
        [beat({ image: ["a"], text: true })],
        [beat({ image: ["b"], text: true }), beat({ image: ["a"], text: true }), beat({ image: ["b"] })],
        [beat({ image: ["c"], text: true })],
      ),
    ).toEqual([["a@0"], ["b@1", "a@2"], ["c@3"]]);
  });
});
