import { describe, expect, test } from "vitest";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import type { Animation } from "../../src/game/modules/ui/types/Animation";
import { enqueueAnimation } from "../../src/game/modules/ui/utils/lineAnimations";
import { elementParts } from "./harness/elementParts";

const animation = (target?: string) => ({ ...(target ? { target: { $name: target } } : {}) }) as unknown as Animation;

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
