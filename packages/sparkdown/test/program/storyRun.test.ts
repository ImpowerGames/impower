import { expect, test } from "vitest";
import type { Value } from "../../src/vm";
import { storyBeats, type PlayedStory } from "./storyRun";

const showing = (display: readonly Value[]): PlayedStory => {
  let left = 1;
  return {
    get canContinue() {
      return left > 0;
    },
    Continue() {
      left -= 1;
      return "Shown.";
    },
    ChoosePathString() {},
    onError: null,
    currentTags: null,
    currentDisplay: display,
  };
};

test("a list in a shown table gives its entries the keys a Luau list has, counted from 1", () => {
  const { beats } = storyBeats(showing([{ target: "action", layers: ["back", { name: "front", at: [3, 4] }] }]));
  expect(beats).toEqual([
    {
      text: "Shown.",
      tags: [],
      tables: [
        [
          ["target", "action"],
          [
            "layers",
            [
              ["1", "back"],
              [
                "2",
                [
                  ["name", "front"],
                  [
                    "at",
                    [
                      ["1", 3],
                      ["2", 4],
                    ],
                  ],
                ],
              ],
            ],
          ],
        ],
      ],
    },
  ]);
});
