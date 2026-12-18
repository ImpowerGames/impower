import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { File } from "../../src/compiler/types/File";
import { addressOf } from "../../src/compiler/types/ProgramAddress";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";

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

const STORY = [
  "define character.ada {",
  '  name = "ADA"',
  "}",
  "",
  ...Array.from({ length: 3 }, (_, s) => [
    `scene scene_${s}`,
    `  The room ${s}. [[show backdrop room_${s} at left]]`,
    `  ((play music track_${s}))`,
    `  ADA [[show portrait ada_${s}:calm]]:`,
    `    Hello ${s}. [[show portrait face_${s}:smile]]`,
    `    First ${s}. .. >`,
    `    .. [[show illustration picture_${s}]]`,
    `    second ${s}.`,
    `  -> scene_${(s + 1) % 3}`,
    "end",
    "",
  ]).flat(),
].join("\n");

const posAt = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const changeOf = (text: string, find: string, by: string) => {
  const offset = text.indexOf(find);
  expect(offset).toBeGreaterThanOrEqual(0);
  return {
    after: text.slice(0, offset) + by + text.slice(offset + find.length),
    contentChanges: [{ range: { start: posAt(text, offset), end: posAt(text, offset + find.length) }, text: by }],
  };
};

const sceneAssetsOf = (program: SparkProgram) =>
  JSON.parse(
    JSON.stringify(program.sceneAssets, (key, value) =>
      key === "address" && typeof value === "number"
        ? program.chunks!.locationOf(value)
        : key === "scope"
          ? value.map(([decision, arm]: [number, number]) => [program.chunks!.locationOf(addressOf(decision, 0)), arm])
          : value,
    ),
  );

const quiet = <T>(fn: () => T): T => {
  const { warn, error } = console;
  console.warn = console.error = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
    console.error = error;
  }
};

const coldSceneAssets = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [file(text, 1)] });
  return sceneAssetsOf(compiler.compile({ textDocument: { uri: URI } }).program);
};

const started = () => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [file(STORY, 1)] });
  compiler.compile({ textDocument: { uri: URI } });
  return compiler;
};

const capturesOf = (compiler: SparkdownCompiler) =>
  new Map<string, object>((compiler as any)._story.lastCapturedSceneAssets?.captures);

const keptScenes = (before: Map<string, object>, after: Map<string, object>) =>
  [...after].filter(([name, capture]) => name.startsWith("scene_") && before.get(name) === capture).map(([name]) => name);

const EDITS: [name: string, find: string, by: string][] = [
  ["the asset of a directive in a line of narration", "room_1 at left", "hall_1 at left"],
  ["a clause of a directive in a line of narration", "room_1 at left", "room_1 at right"],
  ["an audio directive's asset", "track_1", "theme_1"],
  ["the attribute of a directive in a line of dialogue", "face_1:smile", "face_1:frown"],
  ["the asset of a directive in a speaker's cue", "ada_1:calm", "ada_1:stern"],
  ["the asset of a directive that carries a box on", "picture_1", "drawing_1"],
];

describe("an edit of only a display directive's content (I-3275)", () => {
  it.each(EDITS)(
    "after %s, a preview and a compile give a cold compile's scene assets and keep the other scenes' captures",
    (_name, find, by) => {
      quiet(() => {
        const compiler = started();
        const { after, contentChanges } = changeOf(STORY, find, by);
        const before = capturesOf(compiler);
        const cold = coldSceneAssets(after);
        expect(cold).not.toEqual(coldSceneAssets(STORY));
        const previewed = compiler.previewCompile({
          root: { uri: URI },
          textDocument: { uri: URI, version: 1 },
          contentChanges,
        } as never) as any;
        expect(sceneAssetsOf(previewed.program)).toEqual(cold);
        expect(keptScenes(before, capturesOf(compiler))).toEqual(["scene_0", "scene_2"]);
        compiler.updateDocument({ textDocument: { uri: URI, version: 2 }, contentChanges } as never);
        expect(sceneAssetsOf(compiler.compile({ textDocument: { uri: URI } }).program)).toEqual(cold);
        expect(keptScenes(before, capturesOf(compiler))).toEqual(["scene_0", "scene_2"]);
      });
    },
  );
});
