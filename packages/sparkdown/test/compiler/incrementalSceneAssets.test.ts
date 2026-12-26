import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { File } from "../../src/compiler/types/programTypes";
import { addressOf } from "../../src/compiler/types/programAddress";
import type { SparkProgram } from "../../src/compiler/types/programTypes";

const URI = "file://proj/main.sd";

const file = (text: string, version: number): File => ({
  uri: URI,
  type: "script",
  name: "main",
  ext: "sd",
  text,
  version,
  languageId: "sparkdown",
});

const SCENES = 6;

function fixture(): string {
  const L: string[] = [];
  L.push("store trust = 0");
  L.push("");
  for (let s = 0; s < SCENES; s++) {
    L.push(`scene scene_${s}`);
    L.push(`  [[show backdrop location_${s}]]`);
    L.push(`  ((play music track_${s}))`);
    L.push(`  Line one in scene ${s}.`);
    L.push(`  Another line. [[show portrait face_${s}:smile]]`);
    L.push(`  -> scene_${(s + 1) % SCENES}`);
    L.push("end");
    L.push("");
  }
  return L.join("\n");
}

function posAt(text: string, offset: number) {
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    if (text[i] === "\n") {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, character: offset - lineStart };
}

function sceneAssetsOf(program: SparkProgram) {
  const placed = (scope: [number, number][]) =>
    scope.map(([decision, arm]) => [
      program.chunks!.locationOf(addressOf(decision, 0)),
      arm,
    ]);
  return JSON.parse(
    JSON.stringify(program.sceneAssets, (key, value) =>
      key === "address" && typeof value === "number"
        ? program.chunks!.locationOf(value)
        : key === "scope"
          ? placed(value)
          : key === "arms"
            ? Object.entries<[number, number][][]>(value).map(([name, scopes]) => [name, scopes.map(placed)])
            : value,
    ),
  );
}

function coldSceneAssets(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [file(text, 1)] });
  return sceneAssetsOf(compiler.compile({ textDocument: { uri: URI } }).program);
}

function quiet<T>(fn: () => T): T {
  const realWarn = console.warn;
  const realError = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.warn = realWarn;
    console.error = realError;
  }
}

describe("incremental sceneAssets", () => {
  it("an edit inside one scene changes that scene's assets and leaves the others", () => {
    quiet(() => {
      const base = fixture();
      const compiler = new SparkdownCompiler();
      compiler.configure({ files: [file(base, 1)] });
      const first = compiler.compile({ textDocument: { uri: URI } }).program;

      const find = "location_1]]";
      const replace = "location_1_edited]]";
      const offset = base.indexOf(find);
      expect(offset).toBeGreaterThanOrEqual(0);
      const start = posAt(base, offset);
      const end = posAt(base, offset + find.length);
      const after =
        base.slice(0, offset) + replace + base.slice(offset + find.length);

      compiler.updateDocument({
        textDocument: { uri: URI, version: 2 },
        contentChanges: [{ range: { start, end }, text: replace }],
      });
      const second = compiler.compile({ textDocument: { uri: URI } }).program;

      expect(sceneAssetsOf(second)).toEqual(coldSceneAssets(after));
      expect(second.sceneAssets!["scene_1"]!.image).toEqual([
        "location_1_edited",
        "face_1:smile",
      ]);
      expect(second.sceneAssets!["scene_1"]!.successors).toEqual(["scene_2"]);
      expect(second.sceneAssets!["scene_3"]!.beats).toEqual(
        first.sceneAssets!["scene_3"]!.beats,
      );
    });
  });

  it("a recompile with no change keeps sceneAssets on the returned program", () => {
    quiet(() => {
      const text = fixture();
      const compiler = new SparkdownCompiler();
      compiler.configure({ files: [file(text, 1)] });
      const first = compiler.compile({ textDocument: { uri: URI } }).program;
      const second = compiler.compile({ textDocument: { uri: URI } }).program;
      expect(second.sceneAssets).toBeDefined();
      expect(second.sceneAssets).toEqual(first.sceneAssets);
    });
  });

  describe("over a story of scenes, branches and nested bodies", () => {
    const branch = (name: string, s: number) =>
      [`  branch ${name}`, `    [[show portrait ${name}_${s}]]`, `    The ${name} line.`, "  end", ""].join("\n");
    const option = (s: number, target: number) =>
      [`      * Pick ${s}`, `        [[show portrait picked_${s}]]`, `        -> scene_${target}`].join("\n");
    const STORY = [
      "store trust = 0",
      "",
      ...Array.from({ length: 4 }, (_, s) => [
        `scene scene_${s}`,
        `  [[show backdrop location_${s}]]`,
        `  Line one in scene ${s}.`,
        "  if trust > 0 then",
        `    [[show portrait nested_${s}]]`,
        "    choose",
        option(s, (s + 1) % 4),
        "    end",
        "  end",
        `  -> scene_${s}.left`,
        branch("left", s) + branch("right", s) + "end",
        "",
      ]).flat(),
      "function tally()",
      "  return 1",
      "end",
      "",
    ].join("\n");

    const started = () => {
      const compiler = new SparkdownCompiler();
      compiler.configure({ files: [file(STORY, 1)] });
      compiler.compile({ textDocument: { uri: URI } });
      return compiler;
    };

    const changeOf = (text: string, find: string, by: string) => {
      const offset = text.indexOf(find);
      expect(offset).toBeGreaterThanOrEqual(0);
      return {
        after: text.slice(0, offset) + by + text.slice(offset + find.length),
        contentChanges: [
          { range: { start: posAt(text, offset), end: posAt(text, offset + find.length) }, text: by },
        ],
      };
    };

    const capturesOf = (compiler: SparkdownCompiler) =>
      new Map<string, object>((compiler as any)._story.lastCapturedSceneAssets?.captures);

    const keptScenes = (before: Map<string, object>, after: Map<string, object>) =>
      [...after]
        .filter(([name, capture]) => name.startsWith("scene_") && before.get(name) === capture)
        .map(([name]) => name);

    const OTHER_SCENES = ["scene_0", "scene_2", "scene_3"];
    const EVERY_SCENE = ["scene_0", "scene_1", "scene_2", "scene_3"];
    const EDITS: [name: string, find: string, by: string, keeps: string[]][] = [
      ["a directive in the scene", "location_1", "elsewhere", OTHER_SCENES],
      ["a directive in an if body", "nested_1", "deeper", OTHER_SCENES],
      ["a directive in an option's body", "picked_1", "chosen", OTHER_SCENES],
      ["an option's target", option(1, 2), option(1, 3), OTHER_SCENES],
      ["a directive in a branch", "left_1", "leftward", OTHER_SCENES],
      ["a line in a nested body", "    [[show portrait nested_1]]", "    New line.\n    [[show portrait nested_1]]", OTHER_SCENES],
      ["the order of two branches", branch("left", 1) + branch("right", 1), branch("right", 1) + branch("left", 1), OTHER_SCENES],
      ["a deleted branch", branch("right", 1), "", OTHER_SCENES],
      ["a blank line above every scene", "store trust = 0\n", "store trust = 0\n\n", EVERY_SCENE],
    ];

    const TWO_ARMS = [
      "scene start",
      "  Opening.",
      "  if trust > 0 then",
      "    Line A.",
      "    -> left",
      "  else",
      "    -> right",
      "  end",
      "end",
      "",
      "scene left",
      "  Left.",
      "end",
      "",
      "scene right",
      "  Right.",
      "end",
      "",
    ].join("\n");
    const ARM_EDITS: [name: string, from: string, find: string, by: string, armed: string[]][] = [
      ["a line and an if above the block", TWO_ARMS, "  Opening.", "  Opening.\n  if trust > 5 then\n    More.\n  end", ["left", "right"]],
      ["a divert moved into an arm", TWO_ARMS.replace("  end\nend", "  end\n  -> right\nend"), "  end\n  -> right\nend", "  end\nend", ["left", "right"]],
      ["a divert moved out of its arm", TWO_ARMS, "    -> right\n  end", "    Line B.\n  end\n  -> right", ["left"]],
    ];

    it.each(ARM_EDITS)("after %s, the arms that lead to a scene are what a cold compile gives", (_name, from, find, by, armed) => {
      quiet(() => {
        const compiler = new SparkdownCompiler();
        compiler.configure({ files: [file(`store trust = 0\n${from}`, 1)] });
        const text = `store trust = 0\n${from}`;
        compiler.compile({ textDocument: { uri: URI } });
        const { after, contentChanges } = changeOf(text, find, by);
        const cold = coldSceneAssets(after);
        const previewed = compiler.previewCompile({
          root: { uri: URI },
          textDocument: { uri: URI, version: 1 },
          contentChanges,
        } as never) as any;
        expect(sceneAssetsOf(previewed.program)).toEqual(cold);
        compiler.updateDocument({ textDocument: { uri: URI, version: 2 }, contentChanges } as never);
        const { program } = compiler.compile({ textDocument: { uri: URI } });
        expect(sceneAssetsOf(program)).toEqual(cold);
        expect(Object.keys(program.sceneAssets!["start"]!.arms ?? {}).sort()).toEqual(armed);
      });
    });

    it.each(EDITS)("after %s, a preview and a compile keep the other scenes' captures and give what a cold compile gives", (_name, find, by, keeps) => {
      quiet(() => {
        const compiler = started();
        const { after, contentChanges } = changeOf(STORY, find, by);
        const before = capturesOf(compiler);
        const cold = coldSceneAssets(after);
        const previewed = compiler.previewCompile({
          root: { uri: URI },
          textDocument: { uri: URI, version: 1 },
          contentChanges,
        } as never) as any;
        expect(sceneAssetsOf(previewed.program)).toEqual(cold);
        expect(keptScenes(before, capturesOf(compiler))).toEqual(keeps);
        compiler.updateDocument({ textDocument: { uri: URI, version: 2 }, contentChanges } as never);
        expect(sceneAssetsOf(compiler.compile({ textDocument: { uri: URI } }).program)).toEqual(cold);
        expect(keptScenes(before, capturesOf(compiler))).toEqual(keeps);
      });
    });

    it("alternating previews and compiles each end where a cold compile does", () => {
      quiet(() => {
        const compiler = started();
        let text = STORY;
        let version = 1;
        for (const [, find, by] of EDITS) {
          const speculative = changeOf(text, "right_2", "speculative_2");
          const previewed = compiler.previewCompile({
            root: { uri: URI },
            textDocument: { uri: URI, version },
            contentChanges: speculative.contentChanges,
          } as never) as any;
          expect(sceneAssetsOf(previewed.program)).toEqual(coldSceneAssets(speculative.after));
          if (!text.includes(find)) continue;
          const { after, contentChanges } = changeOf(text, find, by);
          version += 1;
          compiler.updateDocument({ textDocument: { uri: URI, version }, contentChanges } as never);
          const { program } = compiler.compile({ textDocument: { uri: URI } });
          expect(sceneAssetsOf(program)).toEqual(coldSceneAssets(after));
          text = after;
        }
      });
    });

    it("reads every scene again after the string and symbol tables are reseeded, and keeps them from then on", () => {
      quiet(() => {
        const compiler = started();
        const seeded = capturesOf(compiler);
        compiler.chunkStore!.reseed();
        const first = changeOf(STORY, "location_1", "elsewhere");
        compiler.updateDocument({ textDocument: { uri: URI, version: 2 }, contentChanges: first.contentChanges } as never);
        expect(sceneAssetsOf(compiler.compile({ textDocument: { uri: URI } }).program)).toEqual(coldSceneAssets(first.after));
        const reseeded = capturesOf(compiler);
        expect(keptScenes(seeded, reseeded)).toEqual([]);
        const second = changeOf(first.after, "left_1", "leftward");
        compiler.updateDocument({ textDocument: { uri: URI, version: 3 }, contentChanges: second.contentChanges } as never);
        expect(sceneAssetsOf(compiler.compile({ textDocument: { uri: URI } }).program)).toEqual(coldSceneAssets(second.after));
        expect(keptScenes(reseeded, capturesOf(compiler))).toEqual(OTHER_SCENES);
      });
    });

    it("across two scripts that declare one scene twice, keeps the scenes an edit did not touch", () => {
      quiet(() => {
        const CHAPTER = "file://proj/chapter.sd";
        const chapterText = STORY.slice(STORY.indexOf("scene scene_0"), STORY.indexOf("function tally")).replace(
          /scene_([012])/g,
          (_, s) => `scene_${Number(s) + 4}`,
        );
        const project = (main: string, chapter: string) => {
          const compiler = new SparkdownCompiler();
          compiler.configure({ files: [file(main, 1), { ...file(chapter, 1), uri: CHAPTER, name: "chapter" }] });
          return compiler;
        };
        const assets = (compiler: SparkdownCompiler) =>
          sceneAssetsOf(compiler.compile({ textDocument: { uri: URI } }).program);
        const compiler = project(STORY, chapterText);
        assets(compiler);
        const before = capturesOf(compiler);
        const inMain = changeOf(STORY, "  Line one in scene 0.", "  A new line.\n  Line one in scene 0.");
        compiler.updateDocument({ textDocument: { uri: URI, version: 2 }, contentChanges: inMain.contentChanges } as never);
        expect(assets(compiler)).toEqual(assets(project(inMain.after, chapterText)));
        const between = capturesOf(compiler);
        expect(keptScenes(before, between).sort()).toEqual(["scene_1", "scene_2", "scene_3", "scene_4", "scene_5", "scene_6"]);
        const inChapter = changeOf(chapterText, "left_1", "leftward");
        compiler.updateDocument({ textDocument: { uri: CHAPTER, version: 2 }, contentChanges: inChapter.contentChanges } as never);
        expect(assets(compiler)).toEqual(assets(project(inMain.after, inChapter.after)));
        expect(keptScenes(between, capturesOf(compiler)).sort()).toEqual(["scene_0", "scene_1", "scene_2", "scene_3", "scene_4", "scene_6"]);
        const mainTwice = changeOf(inMain.after, "nested_3", "deeper");
        compiler.updateDocument({ textDocument: { uri: URI, version: 3 }, contentChanges: mainTwice.contentChanges } as never);
        expect(assets(compiler)).toEqual(assets(project(mainTwice.after, inChapter.after)));
        const chapterTwice = changeOf(inChapter.after, "right_3", "rightward");
        compiler.updateDocument({ textDocument: { uri: CHAPTER, version: 3 }, contentChanges: chapterTwice.contentChanges } as never);
        expect(assets(compiler)).toEqual(assets(project(mainTwice.after, chapterTwice.after)));
      });
    });
  });
});
