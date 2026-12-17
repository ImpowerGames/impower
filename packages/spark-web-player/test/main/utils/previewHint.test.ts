import { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import { type AssetItem } from "@impower/spark-engine/src/game/modules/assets/types/AssetItem";
import { beatIndexIn } from "@impower/spark-engine/src/game/modules/assets/utils/previewWindow";
import { buildAttributeVocabulary } from "@impower/sparkdown/src/attributes";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { type File } from "@impower/sparkdown/src/compiler/types/File";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { programLocator } from "@impower/sparkdown/src/compiler/utils/programLocator";
import { describe, expect, it } from "vitest";
import { resolveImageItems } from "../../../src/main/utils/resolveImageItems";
import {
  applyPreviewHint,
  planPreviewCompileHint,
  planPreviewHint,
  predictDistanceOf,
  type PreviewHintCache,
  type PreviewHintState,
} from "../../../src/main/utils/previewHint";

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
    const context = JSON.stringify(canonical.context!["filtered_image"]);
    const hint = planPreviewCompileHint(canonical, URI, [`  ${after}`]);
    expect(JSON.stringify(canonical.context!["filtered_image"])).toBe(context);
    const edited = compile(scene(after), 2, files);
    const names = edited.sceneAssets!["A"]!.beats.flatMap((b) => b.image ?? []);
    const game = new Game({ program: edited } as any);
    return {
      hint,
      engine: game.module.assets.resolveImageItems(names),
      known: names.every((name) => name in (canonical.context!["filtered_image"] ?? {})),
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
      expect({ line, hint: planPreviewCompileHint(canonical, URI, [line]) }).toEqual({ line, hint: [] });
    }
  });
});

describe("planPreviewHint", () => {
  const program = compile(STORY);
  const plan = (line: number, last?: PreviewHintState) =>
    planPreviewHint(program, URI, line, last);

  it("asks for the cursor's beats first, the window next, and the rest of the scene once on entering it", () => {
    const first = plan(3)!;
    expect(first).not.toBeNull();
    expect(srcs(first.cursor)).toEqual([src("bunny"), src("hat")]);
    expect(srcs(first.near)).toEqual([
      src("room"),
      src("bunny"),
      src("hat"),
      src("cat"),
      src("dog"),
    ]);
    expect(srcs(first.rest)).toEqual([]);
    expect(first.state).toMatchObject({
      uri: URI,
      scene: "A",
      beat: 1,
      line: 3,
      nearBeat: 1,
    });
  });

  it("covers the cursor's own beat from any line of it, and never reaches ahead past the window it is issued with", () => {
    const narrow = compile(
      `define config.assets {\n  predict_distance = 1\n}\n\n${STORY}`,
    );
    const beats = narrow.sceneAssets!["A"]!.beats.filter((b) => b.image);
    const locator = programLocator(narrow);
    for (let line = 1; line <= 13; line++) {
      const fresh = planPreviewHint(narrow, URI, line + 4, undefined)!;
      const address = locator.addressAt(URI, line + 4);
      const at = beatIndexIn(beats, locator, address);
      const own = srcs(resolveImageItems(narrow, beats[Math.max(0, at)]!.image ?? []));
      const cursor = srcs(fresh.cursor)!;
      const near = new Set(srcs(fresh.near));
      expect({ line, coversOwn: own!.every((s) => cursor.includes(s)) }).toEqual(
        { line, coversOwn: true },
      );
      const ahead = cursor.filter((s) => !own!.includes(s));
      expect({ line, insideWindow: ahead.every((s) => near.has(s)) }).toEqual(
        { line, insideWindow: true },
      );
    }
  });

  it("asks for the same pictures the engine resolves for the same names", () => {
    const game = new Game({ program } as any);
    const names = program.sceneAssets!["A"]!.beats.flatMap((b) => b.image ?? []);
    for (const name of names) {
      const theirs = game.module.ui.getImageSrcsByName(name) ?? [];
      const ours = srcs(plan(3)!.near)!.filter((s) => theirs.includes(s));
      expect({ name, ours }).toEqual({ name, ours: theirs });
    }
  });

  it("asks for the filtered variant the engine resolves, query string and all", () => {
    const story = `define filtered_image.dim {
  image = hall
  attributes = { "glow" }
}

scene A
  [[show backdrop hall:glow]]
  Line one.
  done
end
`;
    const filtered = compile(story, 1, [svg("hall")]);
    const game = new Game({ program: filtered } as any);
    const theirs = game.module.ui.getImageSrcsByName("hall:glow");
    expect(theirs).toHaveLength(1);
    expect(theirs![0]).toMatch(/^\/file:\/proj\/hall\.svg\?v=1&attributes=/);
    expect(JSON.parse(new URL(theirs![0]!, "https://example.invalid").searchParams.get("attributes")!)).toEqual({ glow: "on" });
    const hint = planPreviewHint(filtered, URI, 6, undefined)!;
    expect(srcs(hint.cursor)).toEqual(theirs);
    expect(srcs(hint.near)).toEqual(theirs);
  });

  it("asks for the files the gate waits for, at each picture's rest pose, for the cursor, the window and the rest of the scene (I-3535)", () => {
    const story = `${BLINK}
define config.assets {
  predict_distance = 1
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
    const game = new Game({ program } as any);
    const gate = (...names: string[]) => game.module.assets.resolveImageItems(names);
    const hint = planPreviewHint(program, URI, story.split("\n").indexOf("  Line one."), undefined)!;
    expect(hint.cursor).toEqual(gate("ava", "bea"));
    expect(hint.near).toEqual(gate("ava", "bea"));
    expect(hint.rest).toEqual(gate("cal", "ava:sad", "bea:sad"));
    expect(decodeURIComponent(srcs(hint.cursor)![0]!)).toContain('"eyes":"closed"');
    expect(hint.cursor.slice(1)).toEqual([
      { kind: "image", src: "/file:/proj/bea.png?v=1", layer: true },
      { kind: "image", src: "/file:/proj/bea eyes.closed.png?v=1", layer: true },
      { kind: "image", src: "/file:/proj/bea mood.calm default.png?v=1", layer: true },
    ]);
  });

  it("asks for nothing again on the same line, or on another line of the same beat", () => {
    const first = plan(3)!;
    expect(plan(3, first.state)).toBeNull();
    const same = plan(4, first.state)!;
    expect(same.cursor).toEqual([]);
    expect(same.near).toEqual([]);
    expect(same.rest).toBeNull();
    expect(same.state.beat).toBe(first.state.beat);
  });

  it("guesses from the beat at or before the cursor, wherever in the beat the cursor is", () => {
    const first = plan(3)!;
    const between = plan(6, first.state)!;
    expect(srcs(between.cursor)).toEqual([src("hat"), src("cat")]);
    expect(between.state.beat).toBe(2);
    const onBeat = plan(10, between.state)!;
    expect(srcs(onBeat.cursor)).toEqual([src("cat"), src("dog")]);
    const below = plan(4)!;
    expect(srcs(below.cursor)).toEqual([src("bunny"), src("hat")]);
    const up = plan(3, below.state)!;
    expect(up.cursor).toEqual([]);
    expect(up.near).toEqual([]);
  });

  it("re-sends the window only when the cursor leaves half of it, not the whole of it", () => {
    const wide = compile(
      `define config.assets {\n  predict_distance = 6\n}\n\n${STORY}`,
    );
    const at = (line: number, last?: PreviewHintState) =>
      planPreviewHint(wide, URI, line + 4, last);
    const first = at(1)!;
    expect(srcs(first.near)).toEqual([
      src("room"),
      src("bunny"),
      src("hat"),
      src("cat"),
    ]);
    const two = at(5, first.state)!;
    expect(two.near).toEqual([]);
    expect(two.state.nearBeat).toBe(0);
    const six = at(10, two.state)!;
    expect(srcs(six.near)).toHaveLength(5);
    expect(six.state.nearBeat).toBe(6);
  });

  it("re-sends the window only when the cursor leaves half of it", () => {
    const narrow = compile(
      `define config.assets {\n  predict_distance = 2\n}\n\n${STORY}`,
    );
    const at = (line: number, last?: PreviewHintState) =>
      planPreviewHint(narrow, URI, line + 4, last);
    const first = at(1)!;
    expect(srcs(first.near)).toEqual([src("room"), src("bunny"), src("hat")]);
    const one = at(3, first.state)!;
    expect(one.near).toEqual([]);
    expect(one.state.nearBeat).toBe(0);
    const two = at(5, one.state)!;
    expect(srcs(two.near)).toEqual([src("room"), src("bunny"), src("hat")]);
    expect(two.state.nearBeat).toBe(2);
    expect(two.rest).toBeNull();
  });

  it("counts the window and the hint's next beat in beats that show text, not in beats that name an asset (#2827)", () => {
    const story = `define config.assets {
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
    const lines = story.split("\n");
    const far = planPreviewHint(sparse, URI, lines.indexOf("  Line one."), undefined)!;
    expect(srcs(far.cursor)).toEqual([src("room")]);
    expect(srcs(far.near)).toEqual([src("room")]);
    expect(srcs(far.rest)).toEqual([src("bunny")]);
    const close = planPreviewHint(sparse, URI, lines.indexOf("  Line three."), undefined)!;
    expect(srcs(close.cursor)).toEqual([src("room"), src("bunny")]);
    expect(srcs(close.near)).toEqual([src("bunny")]);
  });

  it("hints again when the cursor moves to where the next picture comes into the window, though its own picture stays the same (#2827)", () => {
    const story = `define config.assets {
  predict_distance = 1
}

scene A
  Line one.
  Line two.
  Line three.
  [[show backdrop room]]
  Line four.
  [[show portrait bunny]]
  Line five.
  Line six.
  Line seven.
  done
end
`;
    const program = compile(story);
    const lines = story.split("\n");
    const at = (text: string, last?: PreviewHintState) =>
      planPreviewHint(program, URI, lines.indexOf(`  ${text}`), last)!;
    const before = at("Line one.");
    expect(before.cursor).toEqual([]);
    const reached = at("Line four.", before.state);
    expect(srcs(reached.cursor)).toEqual([src("room"), src("bunny")]);
    const past = at("Line six.", reached.state);
    const back = at("Line five.", past.state);
    expect(srcs(back.cursor)).toEqual([]);
    const sparse = compile(`define config.assets {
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
`);
    const far = planPreviewHint(sparse, URI, 6, undefined)!;
    expect(srcs(far.cursor)).toEqual([src("room")]);
    const close = planPreviewHint(sparse, URI, 8, far.state)!;
    expect(srcs(close.cursor)).toEqual([src("room"), src("bunny")]);
  });

  it("asks for the scene again when the cursor enters another scene", () => {
    const first = plan(3)!;
    const inB = plan(18, first.state)!;
    expect(inB.state.scene).toBe("B");
    expect(srcs(inB.cursor)).toEqual([src("room2")]);
    expect(inB.rest).not.toBeNull();
  });

  it("asks for the beat's own pictures again after a recompile, and nothing else", () => {
    const first = plan(3)!;
    const recompiled = compile(STORY.replace("portrait bunny", "portrait cat"), 2);
    const again = planPreviewHint(recompiled, URI, 3, first.state)!;
    expect(again).not.toBeNull();
    expect(srcs(again.cursor)).toEqual([src("cat"), src("hat")]);
    expect(again.near).toEqual([]);
    expect(again.rest).toBeNull();
    expect(again.state.version).toBe(recompiled.version);
  });

  it("hints nothing for a line the program places no address at", () => {
    const first = plan(3)!;
    const nowhere = planPreviewHint(program, URI, 999, first.state)!;
    expect(nowhere.state.scene).toBeUndefined();
    expect(nowhere.cursor).toEqual([]);
    expect(nowhere.near).toEqual([]);
    expect(nowhere.rest).toBeNull();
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
      prefetch: (items, priority) =>
        calls.push(`prefetch:${items.length}@${priority}`),
    };
    return { calls, cache };
  };
  const item = (n: number): AssetItem => ({ kind: "image", src: `/p${n}.png` });
  const state: PreviewHintState = {
    uri: URI,
    version: 1,
    scene: "A",
    beat: 0,
    hinted: 0,
    line: 0,
    nearBeat: 0,
  };

  it("hints the cursor's beats, always, and prefetches the window at 2 and the rest at 3", () => {
    const { calls, cache } = fake();
    applyPreviewHint(cache, {
      state,
      cursor: [item(1)],
      near: [item(1), item(2)],
      rest: [item(3)],
    });
    expect(calls).toEqual(["hint:1", "prefetch:2@2", "prefetch:1@3"]);
  });

  it("retires the last hint with an empty one, and skips empty prefetches", () => {
    const { calls, cache } = fake();
    applyPreviewHint(cache, { state, cursor: [], near: [], rest: null });
    expect(calls).toEqual(["hint:0"]);
  });
});
