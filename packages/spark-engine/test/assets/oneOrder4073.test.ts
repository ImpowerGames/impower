import { type File } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import { type Game } from "../../src/game/core/classes/Game";
import { createHarness, MAIN_URI } from "../ui/harness/uiTestHarness";

const image = (name: string): File => ({
  uri: `inmemory:///${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  src: `/file:/proj/${name}.svg?v=1`,
});

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
};

const nameOf = (src: string) => src.split("/").pop()!.split(".")[0]!;

async function aheadOf(story: string, text: string, names: string[]) {
  const line = story.split("\n").findIndex((l) => l.trim() === text);
  const h = createHarness(story, line, { assets: names.map(image), beforeConnect: playing });
  await h.ready;
  h.reset();
  const assets = h.game.module.assets as any;
  const address = h.game.locator.addressAt(MAIN_URI, line, { beat: "last" });
  const scene = h.game.sceneOf(address!)!;
  assets.forgetPrediction();
  assets.predictFrom(scene, address, false);
  const files = h.messages
    .filter((m) => m?.method === "assets/prefetch")
    .flatMap((m) =>
      m.params.items.map((item: any, i: number) => ({
        name: nameOf(item.src),
        priority: m.params.priority,
        line: m.params.lines[i],
      })),
    );
  const drawings = assets._predictor
    .drawAheadPictures(scene, h.game.program.sceneAssets![scene]!, address)
    .map((p: any) => ({ name: p.content.imageNames, line: p.distance }));
  return { files, drawings };
}

const byName = (list: { name: string; line: number }[]) =>
  Object.fromEntries(list.map(({ name, line }) => [name, line]));

describe("files and drawings of the lines ahead count one line the same way (#4073)", () => {
  it("counts every line that shows text, whether it loads something or not", async () => {
    const { files, drawings } = await aheadOf(
      `scene start
  Line now.
  Plain one.
  Plain two.
  [[show portrait a]]
  Line a.
  Plain three.
  [[show portrait b]]
  Line b.
end
`,
      "Line now.",
      ["a", "b"],
    );
    expect(byName(files)).toEqual({ a: 3, b: 5 });
    expect(byName(drawings)).toEqual({ a: 3, b: 5 });
  });

  it("counts the lines of a scene ahead along the way to it, not after its neighbour's", async () => {
    const { files } = await aheadOf(
      `scene start
  Line now.
  if flag then
    -> long
  else
    -> short
  end
end

scene long
  Long one.
  Long two.
  Long three.
  [[show portrait a]]
  Long four.
  done
end

scene short
  [[show portrait b]]
  Short one.
  done
end
`,
      "Line now.",
      ["a", "b"],
    );
    expect(byName(files)).toEqual({ a: 4, b: 1 });
  });
});

const IF = `define config.assets {
  predict_distance = 4
}

scene start
  flag = true
  if flag then
    [[show portrait a]]
    Line A.
  else
    [[show portrait b]]
    Line B.
  end
  [[show portrait c]]
  Line C.
end
`;

const CHOOSE = `scene start
  Line zero.
  choose
    + One
      [[show portrait a]]
      Line A.
    + Two
      [[show portrait b]]
      Line B.
  end
  [[show portrait c]]
  Line C.
end
`;

describe("files load ahead only for lines the story can still reach (#4102)", () => {
  it.each([
    ["if", IF, 1],
    ["choose", CHOOSE, 2],
  ])("lists no file of the other arm of %s, and counts both kinds the same", async (_, story, line) => {
    const { files, drawings } = await aheadOf(story, "Line A.", ["a", "b", "c"]);
    expect(files).toEqual([{ name: "c", priority: 1, line }]);
    expect(byName(drawings)).toEqual({ c: line });
  });

  it("lists both arms while the story has not chosen", async () => {
    const { files } = await aheadOf(CHOOSE, "Line zero.", ["a", "b", "c"]);
    expect(files.map(({ name }) => name).sort()).toEqual(["a", "b", "c"]);
  });
});
