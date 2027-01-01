import { expect, test } from "vitest";
import { WriteImageMessage } from "../../src/game/modules/ui/classes/messages/WriteImageMessage";
import { LeftWrites } from "../../src/game/modules/ui/compose/LeftWrites";

test("a left write whose picture is dropped keeps each travel on the instruction that wrote it (I-2568)", () => {
  const left = new LeftWrites();
  const timing = { delay: "1s", duration: "1s", easing: "ease" };
  left.add([
    WriteImageMessage.type.request({
      target: "backdrop",
      instructions: [
        { control: "animate", targetAnimations: [] },
        { control: "show", content: { background: "", imageNames: "sky", srcs: [] } },
        { control: "animate" },
      ],
      travels: [
        { instruction: 2, timing },
        { instruction: 0, timing: { ...timing, delay: "2s" } },
      ],
      instant: false,
    }),
  ]);
  expect(left.dropPictures("backdrop", 0)).toHaveLength(1);
  const [write] = left.take([], new Set(), []) as ReturnType<typeof WriteImageMessage.type.request>[];
  expect(write!.params.instructions).toEqual([{ control: "animate", targetAnimations: [] }, { control: "animate" }]);
  expect(write!.params.travels).toEqual([
    { instruction: 1, timing },
    { instruction: 0, timing: { ...timing, delay: "2s" } },
  ]);
});
