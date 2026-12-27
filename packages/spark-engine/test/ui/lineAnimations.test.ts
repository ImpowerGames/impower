import { describe, expect, test } from "vitest";
import type { ImageInstruction } from "../../src/game/core/types/Instruction";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import type { Animation } from "../../src/game/modules/ui/types/Animation";
import { enqueueAnimation, timedPicture } from "../../src/game/modules/ui/utils/lineAnimations";
import { elementParts } from "./harness/elementParts";

const animation = (target?: string) => ({ ...(target ? { target: { $name: target } } : {}) }) as unknown as Animation;

describe("a picture's line", () => {
  const show = (rest: Partial<ImageInstruction> = {}): ImageInstruction => ({ control: "show", assets: ["mia"], ...rest });

  test("is timed when it says so, or when what it plays takes time", () => {
    const context = { transition: { fade: { $name: "fade", on_hide: "out" } }, animation: { out: { timing: { duration: 2 } } } };
    expect(timedPicture(undefined, show())).toBe(false);
    expect(timedPicture(undefined, show({ with: [] }))).toBe(false);
    expect(timedPicture(undefined, show({ with: [{ name: "shake" }] }))).toBe(true);
    expect(timedPicture(undefined, show({ after: 1 }))).toBe(true);
    expect(timedPicture(undefined, show({ over: 1 }))).toBe(true);
    expect(timedPicture(undefined, show({ using: "fade" }))).toBe(false);
    expect(timedPicture(context as never, show({ using: "fade" }))).toBe(true);
  });
});

describe("an animation queued for an element", () => {
  test("goes to the element itself, or to every element inside it that its target names, after those queued before", () => {
    const { tree, root, add } = elementParts();
    const box = add(root, "box");
    const [one, two] = [add(box, "image"), add(add(box, "row"), "image")];
    add(root, "image");
    const queued = new Map<Element, Animation[]>();
    const queue = (given: Animation) => enqueueAnimation(box, given, queued, (within, target) => tree.searchForAll(within, target));
    const [plain, self, named, inner, none] = [animation(), animation("self"), animation("box"), animation("image"), animation("nothing")];
    [plain, self, named, inner, none].forEach(queue);
    expect([...queued.keys()]).toHaveLength(3);
    expect(queued.get(box)).toEqual([plain, self, named]);
    expect(queued.get(one)).toEqual([inner]);
    expect(queued.get(two)).toEqual([inner]);
  });
});
