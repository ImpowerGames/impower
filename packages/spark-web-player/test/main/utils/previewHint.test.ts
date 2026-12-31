import {
  assetItemKey,
  type AssetItem,
} from "@impower/spark-engine/src/game/modules/assets/types/AssetItem";
import { buildAttributeVocabulary } from "@impower/sparkdown/src/attributes";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { type File } from "@impower/sparkdown/src/compiler/types";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import {
  applyPreviewHint,
  planPreviewCompileHint,
  planPreviewHint,
  predictDistanceOf,
  type PreviewHintCache,
  type PreviewHintState,
} from "../../../src/main/utils/previewHint";
import { gameUnderTest } from "@impower/spark-engine/test/harness/gameUnderTest";

const URI = "file://proj/main.sd";

const asset = (name: string): File => ({
  uri: `file://proj/${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `/file:/proj/${name}.png?v=1`,
});

const STORY = `scene A
  [[show backdrop room]]
  Line one.
  [[show portrait bunny]]
  Line two.
  [[show portrait hat]]
  Line three.
  Line three, continued.
  Line three, and more.
  Line three, at length.
  [[show portrait cat]]
  Line four.
  [[show portrait dog]]
  Line five.
  -> B
end

scene B
  [[show backdrop room2]]
  Line six.
  done
end
`;

const svg = (name: string): File => ({
  uri: `file://proj/${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  src: `/file:/proj/${name}.svg?v=1`,
  attribute_vocabulary: buildAttributeVocabulary([{ key: "glow", name: "glow.on" }]),
});

function compile(source: string, version = 1, extra: File[] = []): SparkProgram {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version,
        languageId: "sparkdown",
      },
      ...["room", "room2", "bunny", "hat", "cat", "dog"].map(asset),
      ...extra,
    ],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } } as any).program;
  program.version = version;
  return program;
}

const srcs = (items: AssetItem[] | null) =>
  items?.map((i) => ("src" in i ? i.src : "")) ?? null;

const src = (name: string) => `/file:/proj/${name}.png?v=1`;

const sound = (name: string): File => ({
  uri: `file://proj/${name}.wav`,
  type: "audio",
  name,
  ext: "wav",
  src: `/file:/proj/${name}.wav?v=1`,
});

const keys = (items: AssetItem[]) => items.map(assetItemKey);

const inScene = (predicted: { next: AssetItem[]; scene: AssetItem[] }) => [...predicted.next, ...predicted.scene];

const BLINK = `define morph.blink {
  blend = "cut"
  keyframes {
    (0%) {
      eyes {
        state = "open"
      }
    }
    (100%) {
      eyes {
        state = "closed"
      }
    }
  }
}
`;
const scene = (directive: string) =>
  `${BLINK}
scene A
  ${directive}
  Line one.
  done
end
`;
const posed = (name: string, ext: string): File => ({
  ...asset(name),
  uri: `file://proj/${name}.${ext}`,
  ext,
  src: `/file:/proj/${name}.${ext}?v=1`,
});
const ava: File = {
  ...posed("ava", "svg"),
  attribute_vocabulary: buildAttributeVocabulary(
    ["eyes.open default", "eyes.closed", "mood.calm default", "mood.sad"].map(
      (name) => ({ key: name, name }),
    ),
  ),
};
const layers = (root: string, ext: string) =>
  ["", " eyes.open default", " eyes.closed", " mood.calm default", " mood.sad"].map(
    (layer) => posed(`${root}${layer}`, ext),
  );

describe("planPreviewCompileHint (#3499)", () => {
  const planned = (before: string, after: string, files: File[]) => {
    const canonical = compile(scene(before), 1, files);
    const context = JSON.stringify(canonical.context!["filteredimage"]);
    const hint = planPreviewCompileHint(canonical, URI, [`  ${after}`], false);
    expect(JSON.stringify(canonical.context!["filteredimage"])).toBe(context);
    const edited = compile(scene(after), 2, files);
    const names = edited.sceneAssets!["A"]!.beats.flatMap((b) => b.image ?? []);
    const game = gameUnderTest({ program: edited } as any);
    return {
      hint,
      engine: game.module.assets.resolveImageItems(names),
      known: names.every((name) => name in (canonical.context!["filteredimage"] ?? {})),
    };
  };

  it("asks for the file the engine shows for a look the script does not name yet, at its morph's rest pose", () => {
    const { hint, engine, known } = planned("[[show portrait ava]]", "[[show portrait ava:sad]]", [ava]);
    expect(known).toBe(false);
    expect(hint).toEqual(engine);
    expect(hint).toHaveLength(1);
    const look = new URL(srcs(hint)![0]!, "https://example.invalid").searchParams.get("attributes")!;
    expect(JSON.parse(look)).toMatchObject({ mood: "sad", eyes: "closed" });
  });

  it("marks the files of a layered bitmap portrait as layers, at its morph's rest pose", () => {
    const { hint, engine, known } = planned("[[show portrait bea]]", "[[show portrait bea:sad]]", layers("bea", "png"));
    expect(known).toBe(false);
    expect(hint).toEqual(engine);
    expect(srcs(hint)).toEqual([
      "/file:/proj/bea.png?v=1",
      "/file:/proj/bea eyes.closed.png?v=1",
      "/file:/proj/bea mood.sad.png?v=1",
    ]);
    expect(hint.every((item) => "layer" in item && item.layer === true)).toBe(true);
  });

  it("never marks the files of a layered SVG portrait as layers", () => {
    const { hint, engine } = planned("[[show portrait cal]]", "[[show portrait cal:sad]]", layers("cal", "svg"));
    expect(hint).toEqual(engine);
    expect(hint.length).toBeGreaterThan(1);
    expect(hint.some((item) => "layer" in item && item.layer)).toBe(false);
  });

  it("reads an edited line's pictures as the grammar does (#3658)", () => {
    for (const line of [
      "[[show portrait ava:sad]]",
      "ADA [[show portrait ava:sad]]:",
      "Say `hi [[show portrait ava:sad]]",
      "A `raw` span, then [[show portrait ava:sad]]",
      "Line one. // [[show portrait ava:sad]]",
      "A `[[show portrait ava:sad]]` raw span",
      "An \\[[show portrait ava:sad]] escape",
    ]) {
      const { hint, engine } = planned("[[show portrait ava]]", line, [ava]);
      expect({ line, hint }).toEqual({ line, hint: engine });
    }
  });

  it("asks for nothing for a line without a picture, a name with no file, or a hidden picture", () => {
    const canonical = compile(scene("[[show portrait ava]]"), 1, [ava]);
    for (const line of ["  Line one.", "  [[show portrait nobody:sad]]", "  [[hide portrait ava]]", "  ((play music ava))"]) {
      expect({ line, hint: planPreviewCompileHint(canonical, URI, [line], true) }).toEqual({ line, hint: [] });
    }
  });
});

describe("planPreviewHint", () => {
  const program = compile(STORY);
  const plan = (line: number, last?: PreviewHintState) =>
    planPreviewHint(program, URI, line, last, false);

  it("asks for the cursor's own beat first, then the beats after it, and none before it", () => {
    const { state, cursor, predicted } = plan(3)!;
    expect(srcs(cursor)).toEqual([src("bunny")]);
    expect(srcs(inScene(predicted!))).toEqual([src("hat"), src("cat"), src("dog")]);
    expect(srcs(predicted!.successors)).toEqual([src("room2")]);
    expect(state).toEqual({ uri: URI, version: 1, scene: "A", beat: 3, audio: false });
  });

  it("asks for every picture the beat shows together, from any of its lines", () => {
    const story = `scene A
  Line zero.
  [[show backdrop room]]
  [[show portrait bunny]]
  Line one.
  Line two.
  [[show portrait cat]]
  Line three.
  done
end
`;
    const grouped = compile(story);
    for (const line of [2, 3, 4]) {
      const { cursor, predicted } = planPreviewHint(grouped, URI, line, undefined, false)!;
      expect({ line, cursor: srcs(cursor) }).toEqual({ line, cursor: [src("room"), src("bunny")] });
      expect(srcs(inScene(predicted!))).toEqual([src("cat")]);
    }
    expect(srcs(planPreviewHint(grouped, URI, 5, undefined, false)!.cursor)).toEqual([src("bunny")]);
  });

  it("predicts the beats the engine predicts for the same line, with the same distance and successors", () => {
    for (const distance of [0, 1, 3, 6]) {
      const story = `override config.assets {
  predict_distance = ${distance}
}

${STORY}`;
      const configured = compile(story);
      const game = gameUnderTest({ program: configured } as any);
      const { _predictor: predictor } = game.module.assets as any;
      for (let line = 5; line < story.split("\n").length - 2; line++) {
        if (!story.split("\n")[line]!.startsWith("  Line")) {
          continue;
        }
        const address = game.locator.addressAt(URI, line, { beat: "last" });
        const scene = game.sceneOf(address);
        if (!scene) {
          continue;
        }
        const theirs = predictor
          .predictFrom(scene, address, false, { audio: false, video: false })
          .map((batch: any) => [batch.priority, keys(batch.items), batch.lines]);
        const { predicted } = planPreviewHint(configured, URI, line, undefined, false)!;
        const ours = [
          [1, keys(predicted!.next), predicted!.lines.next],
          [2, keys(predicted!.scene), predicted!.lines.scene],
          [3, keys(predicted!.successors), predicted!.lines.successors],
        ].filter(([, items]) => (items as string[]).length > 0);
        expect({ distance, line, ours }).toEqual({ distance, line, ours: theirs });
      }
    }
  });

  it.each([
    ["an if", ["  flag = true", "  if flag then"], "  else"],
    ["a choice", ["  choose", "    + One"], "    + Two"],
  ])("asks for no picture of the arm of %s the story did not take, as the engine does (#4102)", (_, first, second) => {
    const lines = [
      "scene A",
      "  Line zero.",
      ...first,
      "      [[show portrait bunny]]",
      "      Line one.",
      second,
      "      [[show portrait hat]]",
      "      Line two.",
      "  end",
      "  [[show portrait cat]]",
      "  Line three.",
      "  done",
      "end",
      "",
    ];
    const branched = compile(lines.join("\n"));
    const game = gameUnderTest({ program: branched } as any);
    const { _predictor: predictor } = game.module.assets as any;
    const ahead = (text: string) => {
      const line = lines.findIndex((l) => l.trim() === text);
      const { predicted } = planPreviewHint(branched, URI, line, undefined, false)!;
      const theirs = predictor
        .predictFrom("A", game.locator.addressAt(URI, line, { beat: "last" }), false, { audio: false, video: false })
        .map((batch: any) => [keys(batch.items), batch.lines]);
      const ours = (["next", "scene", "successors"] as const)
        .map((batch) => [keys(predicted![batch]), predicted!.lines[batch]])
        .filter(([items]) => items!.length > 0);
      expect({ text, ours }).toEqual({ text, ours: theirs });
      return srcs(inScene(predicted!));
    };
    expect(ahead("Line one.")).toEqual([src("cat")]);
    expect(ahead("Line two.")).toEqual([src("cat")]);
    expect(ahead("Line zero.")).toEqual([src("bunny"), src("hat"), src("cat")]);
  });

  it("includes the sounds of the cursor's beat and of the beats ahead only while beat audio is on", () => {
    const story = `scene A
  ((play sound chime))
  [[show backdrop room]]
  Line one.
  ((play music theme))
  [[show portrait bunny]]
  Line two.
  done
end
`;
    const files = [sound("chime"), sound("theme")];
    const noisy = compile(story, 1, files);
    const game = gameUnderTest({ program: noisy } as any);
    const line = story.split("\n").indexOf("  Line one.");
    const on = planPreviewHint(noisy, URI, line, undefined, true)!;
    const chime = game.module.assets.resolveAudioItems(["chime"]);
    const theme = game.module.assets.resolveAudioItems(["theme"]);
    expect(chime).toHaveLength(1);
    expect(on.cursor).toEqual([...game.module.assets.resolveImageItems(["room"]), ...chime]);
    expect(inScene(on.predicted!)).toEqual([...game.module.assets.resolveImageItems(["bunny"]), ...theme]);
    const off = planPreviewHint(noisy, URI, line, on.state, false)!;
    expect([...off.cursor, ...inScene(off.predicted!)].map((item) => item.kind)).toEqual(["image", "image"]);
    expect(planPreviewHint(noisy, URI, line, off.state, false)).toBeNull();
    expect(planPreviewCompileHint(noisy, URI, ["  ((play sound theme))"], true)).toEqual(theme);
    expect(planPreviewCompileHint(noisy, URI, ["  ((play sound theme))"], false)).toEqual([]);
  });

  it("asks for the same pictures the engine resolves for the same names", () => {
    const game = gameUnderTest({ program } as any);
    const names = program.sceneAssets!["A"]!.beats.flatMap((b) => b.image ?? []);
    for (const name of names) {
      const theirs = game.module.ui.getImageSrcsByName(name) ?? [];
      const { cursor, predicted } = plan(1)!;
      const ours = srcs([...cursor, ...inScene(predicted!)])!.filter((s) => theirs.includes(s));
      expect({ name, ours }).toEqual({ name, ours: theirs });
    }
  });

  it("asks for the filtered variant the engine resolves, query string and all", () => {
    const story = `define filteredimage.dim {
  image = image.hall
  attributes = { "glow" }
}

scene A
  [[show backdrop hall:glow]]
  Line one.
  done
end
`;
    const filtered = compile(story, 1, [svg("hall")]);
    const game = gameUnderTest({ program: filtered } as any);
    const theirs = game.module.ui.getImageSrcsByName("hall:glow");
    expect(theirs).toHaveLength(1);
    expect(theirs![0]).toMatch(/^\/file:\/proj\/hall\.svg\?v=1&attributes=/);
    expect(JSON.parse(new URL(theirs![0]!, "https://example.invalid").searchParams.get("attributes")!)).toEqual({ glow: "on" });
    const hint = planPreviewHint(filtered, URI, 6, undefined, false)!;
    expect(srcs(hint.cursor)).toEqual(theirs);
  });

  it("asks for the files the gate waits for, at each picture's rest pose, for the cursor and the beats ahead (I-3535)", () => {
    const story = `${BLINK}
override config.assets {
  predict_distance = 4
}

scene A
  [[show portrait ava]]
  Line one.
  [[show portrait bea]]
  Line two.
  Line three.
  Line four.
  [[show portrait cal]]
  Line five.
  [[show portrait ava:sad]]
  Line six.
  [[show portrait bea:sad]]
  Line seven.
  done
end
`;
    const program = compile(story, 1, [ava, ...layers("bea", "png"), ...layers("cal", "svg")]);
    const game = gameUnderTest({ program } as any);
    const gate = (...names: string[]) => game.module.assets.resolveImageItems(names);
    const hint = planPreviewHint(program, URI, story.split("\n").indexOf("  Line one."), undefined, false)!;
    expect(hint.cursor).toEqual(gate("ava"));
    expect(inScene(hint.predicted!)).toEqual(gate("bea", "cal"));
    expect(decodeURIComponent(srcs(hint.cursor)![0]!)).toContain('"eyes":"closed"');
    expect(inScene(hint.predicted!).slice(0, 3)).toEqual([
      { kind: "image", src: "/file:/proj/bea.png?v=1", layer: true },
      { kind: "image", src: "/file:/proj/bea eyes.closed.png?v=1", layer: true },
      { kind: "image", src: "/file:/proj/bea mood.calm default.png?v=1", layer: true },
    ]);
  });

  it("asks for nothing again on the same line, or on another line of the same beat", () => {
    const first = plan(3)!;
    expect(plan(3, first.state)).toBeNull();
    expect(plan(4, first.state)).toBeNull();
  });

  it("replaces the prediction at each beat the cursor moves to, forward or back", () => {
    const first = plan(3)!;
    const ahead = plan(6, first.state)!;
    expect(srcs(ahead.cursor)).toEqual([src("hat")]);
    expect(srcs(inScene(ahead.predicted!))).toEqual([src("cat"), src("dog")]);
    const back = plan(3, ahead.state)!;
    expect(srcs(back.cursor)).toEqual([src("bunny")]);
    expect(srcs(inScene(back.predicted!))).toEqual([src("hat"), src("cat"), src("dog")]);
  });

  it("counts the distance in beats that show text, not in beats that name an asset (#2827)", () => {
    const story = `override config.assets {
  predict_distance = 1
}

scene A
  [[show backdrop room]]
  Line one.
  Line two.
  Line three.
  [[show portrait bunny]]
  Line four.
  done
end
`;
    const sparse = compile(story);
    const at = (text: string) =>
      planPreviewHint(sparse, URI, story.split("\n").indexOf(`  ${text}`), undefined, false)!;
    expect(srcs(at("Line one.").cursor)).toEqual([src("room")]);
    expect(srcs(inScene(at("Line one.").predicted!))).toEqual([]);
    expect(srcs(at("Line three.").cursor)).toEqual([src("room")]);
    expect(srcs(inScene(at("Line three.").predicted!))).toEqual([src("bunny")]);
  });

  it("predicts from the cursor when it enters another scene", () => {
    const inB = plan(18, plan(3)!.state)!;
    expect(inB.state.scene).toBe("B");
    expect(srcs(inB.cursor)).toEqual([src("room2")]);
    expect(inB.predicted).toEqual({ next: [], scene: [], successors: [], lines: { next: [], scene: [], successors: [] } });
  });

  it("asks again after a recompile", () => {
    const first = plan(3)!;
    const recompiled = compile(STORY.replace("portrait bunny", "portrait cat"), 2);
    const again = planPreviewHint(recompiled, URI, 3, first.state, false)!;
    expect(srcs(again.cursor)).toEqual([src("cat")]);
    expect(srcs(inScene(again.predicted!))).toEqual([src("hat"), src("cat"), src("dog")]);
    expect(again.state.version).toBe(recompiled.version);
  });

  it("clears the prediction at a line the program places no address at", () => {
    const nowhere = planPreviewHint(program, URI, 999, plan(3)!.state, false)!;
    expect(nowhere.state.scene).toBeUndefined();
    expect(nowhere.cursor).toEqual([]);
    expect(nowhere.predicted).toEqual({ next: [], scene: [], successors: [], lines: { next: [], scene: [], successors: [] } });
  });
});

describe("a preview hint in a scene whose name starts with two underscores (I-4118)", () => {
  const plain = compile(STORY);
  const named = compile(
    STORY.replace("scene A", "scene __A").replace("scene B", "scene __B").replace("-> B", "-> __B"),
  );

  it("asks for the pictures a scene with any other name asks for", () => {
    for (const line of [2, 4, 13, 18]) {
      const expected = planPreviewHint(plain, URI, line, undefined, false)!;
      const hint = planPreviewHint(named, URI, line, undefined, false)!;
      expect(hint.state.scene).toBe(`__${expected.state.scene}`);
      expect(srcs(hint.cursor)).toEqual(srcs(expected.cursor));
      expect(hint.predicted).toEqual(expected.predicted);
    }
    const first = planPreviewHint(named, URI, 2, undefined, false)!;
    expect(srcs(inScene(first.predicted!))).toEqual(["bunny", "hat", "cat", "dog"].map(src));
    expect(srcs(first.predicted!.successors)).toEqual([src("room2")]);
  });
});

describe("predictDistanceOf", () => {
  const withAssets = (assets: Record<string, unknown> | undefined) =>
    ({ context: { config: { assets } } }) as unknown as SparkProgram;

  it("reads the compiled program's value, and reads a missing or invalid one as 0, the documented off value", () => {
    expect(predictDistanceOf(withAssets({ predict_distance: 5 }))).toBe(5);
    expect(predictDistanceOf(withAssets({}))).toBe(0);
    expect(predictDistanceOf(withAssets({ predict_distance: -1 }))).toBe(0);
    expect(predictDistanceOf(withAssets({ predict_distance: "far" }))).toBe(0);
    expect(predictDistanceOf({} as SparkProgram)).toBe(0);
  });
});

describe("applyPreviewHint", () => {
  const fake = () => {
    const calls: string[] = [];
    const cache: PreviewHintCache = {
      hint: (items) => calls.push(`hint:${items.length}`),
      predict: (items, priority, replace, lines) =>
        calls.push(`${replace ? "replace" : "add"}:${items.length}@${priority}#${lines}`),
    };
    return { calls, cache };
  };
  const item = (n: number): AssetItem => ({ kind: "image", src: `/p${n}.png` });

  it("hints the cursor's beat and replaces the prediction, the nearest line with pictures at 1, the rest of its scene at 2 and the later scenes at 3", () => {
    const { calls, cache } = fake();
    applyPreviewHint(cache, {
      cursor: [item(1)],
      predicted: {
        next: [item(1)],
        scene: [item(2)],
        successors: [item(3)],
        lines: { next: [0], scene: [1], successors: [2] },
      },
    });
    expect(calls).toEqual(["hint:1", "replace:1@1#0", "add:1@2#1", "add:1@3#2"]);
  });

  it("replaces the last hint and leaves the prediction alone for a suggestion's hint", () => {
    const { calls, cache } = fake();
    applyPreviewHint(cache, { cursor: [item(1)], predicted: null });
    expect(calls).toEqual(["hint:1"]);
  });
});
