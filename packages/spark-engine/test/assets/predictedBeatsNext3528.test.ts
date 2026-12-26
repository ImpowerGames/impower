import type { SceneAssets, SceneBeat } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import { predictedBeats } from "../../src/game/modules/assets/utils/predictedBeats";

const scene = (beats: SceneBeat[]): SceneAssets => ({
  kind: "scene",
  beats,
  image: [],
  audio: [],
  layouts: [],
  loads: [],
  successors: [],
  calls: [],
});

describe("the nearest predicted line that shows pictures (#3528)", () => {
  it("takes the line's text beat with the pictures shown before it", () => {
    const beats: SceneBeat[] = [
      { address: 0, text: true },
      { address: 1, image: ["a"] },
      { address: 2, text: true },
      { address: 3, image: ["b"] },
      { address: 4, text: true },
    ];
    const predicted = predictedBeats({ main: scene(beats) }, "main", 0, 0);
    expect(predicted.next.map(({ beat }) => beat.address)).toEqual([0, 1, 2]);
    expect(predicted.scene.map(({ beat }) => beat.address)).toEqual([3, 4]);
  });

  it("takes every picture of a scene's last directives, which show together", () => {
    const beats: SceneBeat[] = [
      { address: 0, text: true },
      { address: 1, image: ["a"] },
      { address: 2, image: ["b"] },
    ];
    const predicted = predictedBeats({ main: scene(beats) }, "main", 0, 0);
    expect(predicted.next.flatMap(({ beat }) => beat.image ?? [])).toEqual(["a", "b"]);
    expect(predicted.scene).toEqual([]);
  });
});
