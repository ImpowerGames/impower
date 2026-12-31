import { type File } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import { type Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks, MAIN_URI } from "../ui/harness/uiTestHarness";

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

async function aheadOf(story: string, text: string, names: string[], loaded: string[] = []) {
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
  if (loaded.length > 0) {
    assets.runLoad(loaded.map((name) => ({ name })));
    await flushMicrotasks(100);
  }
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

const IF = `override config.assets {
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

  const DIVERTS: Record<string, string> = {
    if: `scene start
  flag = true
  if flag then
    Line A.
    -> left
  else
    -> right
  end
end
`,
    choose: `scene start
  Line zero.
  choose
    + One
      Line A.
      -> left
    + Two
      Line B.
      -> right
  end
end
`,
  };
  const SCENES = `
scene left
  [[show portrait a]]
  Line left.
  done
end

scene right
  [[show portrait b]]
  Line right.
  done
end
`;

  it.each(Object.keys(DIVERTS))("lists no file and no picture of a scene only the other arm of %s diverts to", async (kind) => {
    const { files, drawings } = await aheadOf(DIVERTS[kind]! + SCENES, "Line A.", ["a", "b"], ["left", "right"]);
    expect(files.map(({ name }) => name)).toEqual(["a"]);
    expect(drawings.map(({ name }: { name: string }) => name)).toEqual(["a"]);
  });

  it("lists the scenes of both arms while the story has not chosen, and one that a line outside the arms diverts to", async () => {
    const undecided = await aheadOf(DIVERTS["choose"]! + SCENES, "Line zero.", ["a", "b"], ["left", "right"]);
    expect(undecided.files.map(({ name }) => name).sort()).toEqual(["a", "b"]);
    expect(undecided.drawings.map(({ name }: { name: string }) => name).sort()).toEqual(["a", "b"]);
    const outside = DIVERTS["if"]!.replace("  end\nend", "  end\n  Line C.\n  -> right\nend");
    expect(outside).toContain("Line C.");
    const { files } = await aheadOf(outside + SCENES, "Line A.", ["a", "b"]);
    expect(files.map(({ name }) => name).sort()).toEqual(["a", "b"]);
  });

  const SHAPES: [name: string, story: string, text: string, scenes: string[]][] = [
    ["the same scene from both arms", DIVERTS["if"]!.replace("-> right", "-> left"), "Line A.", ["a"]],
    ["a scene from the other arm and from after the block", DIVERTS["if"]!.replace("  end\nend", "  end\n  -> right\nend"), "Line A.", ["a", "b"]],
    [
      "an if inside the other option of a choose",
      DIVERTS["choose"]!.replace("      -> right", "      if flag then\n        -> right\n      end"),
      "Line A.",
      ["a"],
    ],
    [
      "an if inside the option on screen, whose arm is not decided yet",
      DIVERTS["choose"]!.replace("      -> left", "      if flag then\n        -> left\n      else\n        -> right\n      end"),
      "Line A.",
      ["a", "b"],
    ],
    [
      "the other arm of an if inside a while, which the next turn can take",
      DIVERTS["if"]!.replace("  if flag then", "  while flag do\n  if flag then").replace("  end\nend", "  end\n  end\nend"),
      "Line A.",
      ["a", "b"],
    ],
    [
      "the other arm of an if inside a for",
      DIVERTS["if"]!.replace("  if flag then", "  for i = 1, 3 do\n  if flag then").replace("  end\nend", "  end\n  end\nend"),
      "Line A.",
      ["a", "b"],
    ],
    [
      "a loop inside the arm on screen, beside a scene of the other arm",
      DIVERTS["if"]!.replace("    Line A.\n    -> left", "    while flag do\n      Line A.\n      -> left\n    end"),
      "Line A.",
      ["a"],
    ],
    ["a line after the block", DIVERTS["if"]!.replace("  end\nend", "  end\n  Line C.\nend"), "Line C.", ["a", "b"]],
  ];

  it.each(SHAPES)("follows the scenes the story can still reach: %s", async (_, story, text, scenes) => {
    const { files, drawings } = await aheadOf(story + SCENES, text, ["a", "b"], ["left", "right"]);
    expect(files.map(({ name }) => name).sort()).toEqual(scenes);
    expect(drawings.map(({ name }: { name: string }) => name).sort()).toEqual(scenes);
  });

  it.each(["while flag do", "for i = 1, 3 do"])("lists the lines of the other arm of an if inside `%s`", async (loop) => {
    const story = `scene start
  flag = true
  ${loop}
    if flag then
      [[show portrait a]]
      Line A.
    else
      [[show portrait b]]
      Line B.
    end
  end
end
`;
    const { files, drawings } = await aheadOf(story, "Line A.", ["a", "b"]);
    expect(files.map(({ name }) => name)).toEqual(["b"]);
    expect(drawings.map(({ name }: { name: string }) => name)).toEqual(["b"]);
  });

  it("reads a divert only where a scene holds it: one written in a called function leads nowhere in the scene table", async () => {
    const called = `function visit()
  -> right
end

`;
    const story = DIVERTS["if"]!.replace("    Line A.", "    Line A.\n    & visit()");
    const { files } = await aheadOf(called + story + SCENES, "Line A.", ["a", "b"]);
    expect(files.map(({ name }) => name)).toEqual(["a"]);
  });

  it("lists both arms while the story has not chosen", async () => {
    const { files } = await aheadOf(CHOOSE, "Line zero.", ["a", "b", "c"]);
    expect(files.map(({ name }) => name).sort()).toEqual(["a", "b", "c"]);
  });
});
