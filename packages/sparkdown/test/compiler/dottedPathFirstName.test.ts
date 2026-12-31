import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";
import { coded, reportText } from "../reportText";
import { isUnresolved } from "../missingNames";

const uri = "file:///project/main.sd";
const WARNING = 2;
const UNKNOWN = coded("unresolved-path", { path: "foo.bar" });

const asset = (file: string, type: string): File => ({
  uri: `file:///project/assets/${file}`,
  type,
  name: file.split(".")[0]!,
  ext: file.split(".")[1]!,
  src: `/file:/local/assets/${file}`,
});

const compilerFor = (text: string, seed: boolean, files: File[] = []) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: seed,
    files: [
      { uri, name: "main", type: "script", ext: "sd", text, version: 1, languageId: "sparkdown" },
      ...files,
    ],
  });
  return compiler;
};

const missingIn = (compiler: SparkdownCompiler) =>
  (compiler.compile({ textDocument: { uri } }).program.diagnostics?.[uri] ?? [])
    .map((d) => ({
      range: `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character}`,
      severity: d.severity,
      message: reportText(d),
    }))
    .filter((d) => isUnresolved(d.message));

const missing = (text: string, files: File[] = [], seed = true) => missingIn(compilerFor(text, seed, files));

const unknownAt = (range: string) => ({ range, severity: WARNING, message: UNKNOWN });

describe("a dotted path whose first name nothing declares", () => {
  test.each<[string, string, string]>([
    ["script code", "function f()\n  local x = foo.bar\n  return x\nend\n", "1:12-1:19"],
    ["a define value", "define thing {\n  assets = foo.bar\n}\n", "1:11-1:18"],
    ["a parenthesized define value", "define thing {\n  assets = (foo.bar)\n}\n", "1:12-1:19"],
    ["a list in a define", "define thing {\n  assets = { foo.bar }\n}\n", "1:13-1:20"],
    ["a table in a define", "define thing {\n  assets = { a = 1, b = { c = foo.bar } }\n}\n", "1:30-1:37"],
    ["a nested block of a define", "define thing {\n  assets {\n    c = foo.bar\n  }\n}\n", "2:8-2:15"],
    ["a define of a kind", "define creature { }\ndefine creature.goblin {\n  loot = foo.bar\n}\n", "2:9-2:16"],
    ["a style", "override style.card {\n  corner = foo.bar\n}\n", "1:11-1:18"],
    ["a parenthesized value of a style", "override style.card {\n  corner = (foo.bar)\n}\n", "1:12-1:19"],
    ["a state block of a style", "override style.card {\n  hover {\n    corner = foo.bar\n  }\n}\n", "2:13-2:20"],
    ["a style beside a variable's field", "store wide = 1\noverride style.card {\n  width = wide\n  corner = foo.bar\n}\n", "3:11-3:18"],
    ["an animation", "override animation.pulse {\n  target = foo.bar\n}\n", "1:11-1:18"],
    ["an animation's keyframes", "override animation.pulse {\n  keyframes {\n    { opacity = foo.bar }\n  }\n}\n", "2:16-2:23"],
    ["a theme", "define theme.dusk {\n  scale = foo.bar\n}\n", "1:10-1:17"],
    ["a morph", "define morph.blink {\n  timing { duration = foo.bar }\n}\n", "1:22-1:29"],
    ["an override", "define creature { }\ndefine creature.goblin {\n  loot = 1\n}\noverride creature.goblin {\n  loot = foo.bar\n}\n", "5:9-5:16"],
    ["an override of a style", "override style.card {\n  corner = 1\n}\noverride style.card {\n  corner = foo.bar\n}\n", "4:11-4:18"],
  ])("warns on the path in %s", (_place, text, range) => {
    expect(missing(text)).toEqual([unknownAt(range)]);
    expect(missing(text, [], false)).toEqual([unknownAt(range)]);
  });

  test("warns once beside a local's read", () => {
    expect(
      missing("function outer(v)\n  define thing {\n    n = { a = v, b = foo.bar, c = v.x }\n  }\n  return thing.n\nend\n"),
    ).toEqual([unknownAt("2:21-2:28")]);
  });

  test("follows an edit that declares the first name and one that removes it", () => {
    const compiler = compilerFor("define thing {\n  assets = foo.bar\n}\n", true);
    expect(missingIn(compiler)).toEqual([unknownAt("1:11-1:18")]);
    const declaration = "define foo { bar = 1 }\n";
    compiler.updateDocument({
      textDocument: { uri, version: 2 },
      contentChanges: [{ range: { start: { line: 3, character: 0 }, end: { line: 3, character: 0 } }, text: declaration }],
    } as never);
    expect(missingIn(compiler)).toEqual([]);
    compiler.updateDocument({
      textDocument: { uri, version: 3 },
      contentChanges: [
        { range: { start: { line: 3, character: 0 }, end: { line: 3, character: declaration.length - 1 } }, text: "" },
      ],
    } as never);
    expect(missingIn(compiler)).toEqual([unknownAt("1:11-1:18")]);
  });
});

describe("a dotted path through the globals table", () => {
  test.each<[string, string]>([
    ["a scene", "scene start\n  & n = 1\n  & local m = _G.n\n  {m}\nend\n"],
    ["a function", "function f()\n  return _G.n\nend\n"],
    ["a longer path", "function f()\n  return _G.n.o\nend\n"],
    ["a style and an animation", "override style.card {\n  corner = _G.n\n}\noverride animation.pulse {\n  target = _G.n\n}\n"],
    ["a method call", "function g(self)\n  return 1\nend\nfunction f()\n  return _G:g()\nend\n"],
    ["a define value", "define thing {\n  a = _G.n\n}\n"],
    ["a list and a table in a define", "define thing {\n  a = { _G.n }\n  b = { c = _G.n }\n}\n"],
  ])("gives no warning in %s", (_place, text) => {
    expect(missing(text)).toEqual([]);
    expect(missing(text, [], false)).toEqual([]);
  });
});

describe("a dotted define value whose first name is declared", () => {
  test.each([true, false])("gives no warning (builtins seeded: %s)", (seed) => {
    const text = [
      "store bag = { coin = 1 }",
      "define helper {",
      "  size = 1",
      "}",
      "define creature { }",
      "define creature.goblin {",
      "  hp = 1",
      "}",
      "define style.box {",
      "  width = 1",
      "}",
      "define layeredaudio.mix {",
      "  assets = { audio.song }",
      "}",
      "define other {",
      "  a = bag.coin",
      "  b = helper.size",
      "  c = creature.goblin",
      "  d = style.box",
      "  e = { audio.song, layeredaudio.mix, video.clip, font.face, synth.beep }",
      "  f = { target = layer.self, mix = mixer.none }",
      "}",
      "define synth.beep {",
      "  volume = 1",
      "}",
      "",
    ].join("\n");
    const files = [asset("song.mp3", "audio"), asset("clip.mp4", "video"), asset("face.ttf", "font")];
    expect(missing(text, files, seed)).toEqual([]);
  });

  test("gives no warning in a config kind", () => {
    const text = [
      "store bag = { coin = 1 }",
      "override style.card {",
      "  corner = bag.coin",
      "  width = math.pi",
      "}",
      "override animation.pulse {",
      "  target = layer.self",
      "}",
      "function outer(v)",
      "  define style.inner {",
      "    corner = v.x",
      "  }",
      "end",
      "",
    ].join("\n");
    expect(missing(text)).toEqual([]);
    expect(missing(text, [], false)).toEqual([]);
  });

  test("gives no warning for a parameter of the function around the define", () => {
    expect(missing("function outer(v)\n  define thing {\n    n = v.x\n    m = { v.y }\n  }\n  return thing.n\nend\n")).toEqual([]);
  });

  test.each<[string, string]>([
    ["a pose of a keyframe position", "define morph.blink {\n  keyframes {\n    (from) { mouth = mouth.closed }\n    (to) { mouth { state = \"open\" } }\n  }\n}\n"],
    ["a listed pose", "define morph.blink {\n  keyframes {\n    { mouth = mouth.closed }\n    { mouth { state = \"open\" } }\n  }\n}\n"],
    ["a resting pose", "define morph.blink {\n  rest { mouth = mouth.closed }\n}\n"],
    ["an entry the positions discard", "define morph.blink {\n  keyframes {\n    (from) { mouth.closed }\n    (to) { mouth { state = \"open\" } }\n  }\n}\n"],
  ])("leaves the dotted name in %s of a morph to the pose check", (_place, text) => {
    const program = compilerFor(text, true).compile({ textDocument: { uri } }).program;
    const said = (program.diagnostics?.[uri] ?? []).map((d) => (reportText(d)));
    expect(said.filter((message) => isUnresolved(message))).toEqual([]);
    expect(said.some((message) => message.includes("mouth"))).toBe(true);
  });

  test("keeps only the typed check of a kind that has one", () => {
    const kinds = ["image", "layeredimage", "filteredimage", "color", "framing", "ease", "animation"];
    const text = `define thing {\n${kinds.map((kind) => `  a_${kind} = ${kind}.gone\n  b_${kind} = { ${kind}.gone }\n`).join("")}}\n`;
    expect(missing(text).map((d) => d.message)).toEqual(
      kinds.flatMap((kind) => Array(2).fill(coded("unresolved-name", { type: kind, name: "gone" }))),
    );
  });
});
