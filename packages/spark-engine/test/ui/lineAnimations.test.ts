import { describe, expect, test } from "vitest";
import { MorphTimeline } from "@impower/sparkdown/src/morph/timeline";
import type { MorphTiming } from "@impower/sparkdown/src/morph/types";
import type { ImageInstruction } from "../../src/game/core/types/Instruction";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import type { Animation } from "../../src/game/modules/ui/types/Animation";
import { enqueueAnimation, pictureWriteLength, timedPicture } from "../../src/game/modules/ui/utils/lineAnimations";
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

describe("how long a picture write moves", () => {
  const playing = (delay: string, duration: string, iterations: number | "infinite" = 1) => ({ timing: { delay, duration, iterations } }) as never;

  test("covers every pass of what ends, one instruction after another", () => {
    expect(pictureWriteLength({ instructions: [] })).toBe(0);
    expect(
      pictureWriteLength({
        instructions: [
          { control: "show", content: { background: "", imageNames: "", srcs: [], enterAnimations: [playing("1s", "2s", 3)], previousHideAnimations: [playing("0s", "4s")] } },
          { control: "animate", targetAnimations: [playing("0s", "0.5s")] },
        ],
        travels: [{ instruction: 1, timing: { delay: "0s", duration: "2s", easing: "ease" } }],
      }),
    ).toBe(9500);
  });

  test("counts the change of a drawing, and not what goes on without end", () => {
    const plays = [
      { timing: { delay: 0.1, duration: 0.4, iterations: 2 } },
      { timing: { delay: 0, duration: 9, iterations: "infinite" } },
    ] as never;
    const content = { background: "", imageNames: "", srcs: [], enterAnimations: [playing("0s", "8s", "infinite")] };
    expect(pictureWriteLength({ instructions: [{ control: "show", content: { ...content, morph: { plays, epoch: 0 } } }] })).toBe(900);
    expect(pictureWriteLength({ instructions: [{ control: "show", content: { ...content, pictures: [{ layer: 0, span: 1, files: [{ src: "a", name: "a", plays }] }] } }] })).toBe(900);
  });

  test("lasts until a morph with its longest pauses and every replay is done, and no time for one that follows speech", () => {
    const timing: MorphTiming = {
      trigger: "appear",
      delay: 1,
      duration: 2,
      easing: "linear",
      iterations: 3,
      direction: "normal",
      iteration_delay_min: 0,
      iteration_delay_max: 4,
      replay: [{ from: 0.25, to: 0.75, chance: 1, count: 2, delay_min: 0.5, delay_max: 0.5 }],
    };
    const lengthOf = (given: MorphTiming) =>
      pictureWriteLength({ instructions: [{ control: "show", content: { background: "", imageNames: "", srcs: [], morph: { plays: [{ timing: given }] as never, epoch: 0 } } }] });
    const end = lengthOf(timing) / 1000;
    const longest = new MorphTimeline(timing, () => 1);
    expect(end).toBe(24);
    expect(longest.at(end - 0.01).phase).toBe("playing");
    expect(longest.at(end + 0.01).phase).toBe("done");
    expect(lengthOf({ ...timing, trigger: "speech" })).toBe(0);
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
