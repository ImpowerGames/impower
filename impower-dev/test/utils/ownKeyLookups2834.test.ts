import { describe, expect, test } from "vitest";
import { imageStacks } from "../../src/modules/spark-editor/utils/imageStacks";
import { AS_IS, testerGroups } from "../../src/modules/spark-editor/utils/imageVariants";

const FOLDER = "Assets/Images/Portraits";

const offered = (paths: readonly string[]) => {
  const [stack] = imageStacks(paths);
  return testerGroups(stack!, {}).map((group) => [group.key, group.options, group.default]);
};

describe.each(["mood", "constructor", "toString", "valueOf"])(
  "an attribute group named %s in the asset inspector (I-2834)",
  (name) => {
    test("starts as is when none of its options is a default", () => {
      expect(offered([`${FOLDER}/imani.png`, `${FOLDER}/imani ${name}.happy.png`, `${FOLDER}/imani ${name}.sad.png`])).toEqual([
        [name, [AS_IS, "happy", "sad"], AS_IS],
      ]);
    });

    test("starts on its default option", () => {
      expect(
        offered([`${FOLDER}/imani.png`, `${FOLDER}/imani ${name}.happy.png`, `${FOLDER}/imani ${name}.sad default.png`]),
      ).toEqual([[name, ["sad", "happy"], "sad"]]);
    });
  },
);
