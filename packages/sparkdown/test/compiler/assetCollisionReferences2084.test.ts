import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";

const ROOT = "file:///game/";
const MAIN = `${ROOT}main.sd`;

const script = (text: string, version = 1): File => ({
  uri: MAIN,
  type: "script",
  name: "main",
  ext: "sd",
  text,
  version,
  languageId: "sparkdown",
});

const asset = (path: string, type = "image", extra: Partial<File> = {}): File => {
  const file = path.split("/").at(-1)!;
  return {
    uri: ROOT + path,
    type,
    name: file.split(".")[0]!,
    ext: file.split(".").at(-1)!,
    src: `/${path}?v=1`,
    ...extra,
  };
};

const compilerOf = (lines: readonly string[], files: readonly File[]) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [script(lines.join("\n")), ...files] });
  return compiler;
};

const programOf = (compiler: SparkdownCompiler) =>
  compiler.compile({ textDocument: { uri: MAIN } }).program!;

const collisionsOn = (program: any, uri: string) =>
  ((program.diagnostics?.[uri] ?? []) as any[]).filter((d) =>
    String(d.message?.value ?? d.message).startsWith("Asset name collision"),
  );

const marked = (program: any, lines: readonly string[]) =>
  collisionsOn(program, MAIN).map(({ range }) => {
    expect(range.end.line).toBe(range.start.line);
    return `${range.start.line}:${lines[range.start.line]!.slice(range.start.character, range.end.character)}`;
  });

const warnedIn = (lines: readonly string[], files: readonly File[]) =>
  marked(programOf(compilerOf(lines, files)), lines);

const scene = (...body: string[]) => ["scene start", ...body.map((line) => `  ${line}`), "end", ""];

const BACKDROP = asset("Assets/Backdrops/beach.png");
const PORTRAIT = asset("Assets/Portraits/beach.png");
const BEACHES = [BACKDROP, PORTRAIT];

describe("a script reference to an asset name more than one file provides (I-2084)", () => {
  it("warns on the name as written and points at each file", () => {
    const lines = scene("[[show backdrop beach]]", "Hello.");
    const program = programOf(compilerOf(lines, BEACHES));
    expect(marked(program, lines)).toEqual(["1:beach"]);
    const [warning] = collisionsOn(program, MAIN);
    expect(warning.severity).toBe(2);
    expect(warning.message.value).toBe(
      "Asset name collision: `beach` (image) is provided by more than one file.\n`Assets/Backdrops/beach.png` and `Assets/Portraits/beach.png` share the name, so a script that references `beach` is ambiguous. Rename or remove one of them.",
    );
    expect(warning.relatedInformation.map((info: any) => info.location.uri)).toEqual(BEACHES.map((file) => file.uri));
  });

  it("keeps the last file the program was given as the one the name draws", () => {
    const lines = scene("[[show backdrop beach]]", "Hello.");
    const drawn = (files: readonly File[]) => programOf(compilerOf(lines, files)).context?.["image"]?.["beach"]?.uri;
    expect(drawn(BEACHES)).toBe(PORTRAIT.uri);
    expect(drawn([...BEACHES].reverse())).toBe(BACKDROP.uri);
  });

  it("states the collision once, on the first file, when nothing references the name", () => {
    const lines = scene("Hello.");
    const program = programOf(compilerOf(lines, BEACHES));
    expect(marked(program, lines)).toEqual([]);
    const [warning, ...rest] = collisionsOn(program, BACKDROP.uri);
    expect(rest).toEqual([]);
    expect(warning.message.value).toContain("`Assets/Backdrops/beach.png` and `Assets/Portraits/beach.png`");
    expect(warning.relatedInformation.map((info: any) => info.location.uri)).toEqual([PORTRAIT.uri]);
    expect(collisionsOn(program, PORTRAIT.uri)).toEqual([]);
  });

  it("names all three files that share a name, once per reference", () => {
    const third = asset("Assets/Extras/beach.jpg");
    const lines = scene("[[show backdrop beach]]", "Hello.", "[[show portrait beach]]", "Bye.");
    const program = programOf(compilerOf(lines, [...BEACHES, third]));
    expect(marked(program, lines)).toEqual(["1:beach", "3:beach"]);
    const [warning] = collisionsOn(program, MAIN);
    expect(warning.message.value).toContain(
      "`Assets/Backdrops/beach.png`, `Assets/Portraits/beach.png` and `Assets/Extras/beach.jpg`",
    );
    expect(warning.relatedInformation.map((info: any) => info.location.uri)).toEqual(
      [...BEACHES, third].map((file) => file.uri),
    );
    for (const { uri } of [...BEACHES, third]) expect(collisionsOn(program, uri)).toEqual([]);
  });

  it("does not warn when files of different types share the name", () => {
    expect(
      warnedIn(scene("[[show backdrop beach]]", "((play music beach))", "Hello."), [
        BACKDROP,
        asset("Assets/Music/beach.mp3", "audio"),
      ]),
    ).toEqual([]);
  });

  it("does not warn when names differ only in case", () => {
    expect(
      warnedIn(scene("[[show backdrop beach]]", "[[show backdrop Beach]]", "Hello."), [
        BACKDROP,
        asset("Assets/Portraits/Beach.png"),
      ]),
    ).toEqual([]);
  });

  it("warns on the ambiguous type's reference only when another type holds the same name", () => {
    expect(
      warnedIn(scene("[[show backdrop beach]]", "((play music beach))", "Hello."), [
        BACKDROP,
        asset("Assets/Music/beach.mp3", "audio"),
        asset("Assets/Sounds/beach.wav", "audio"),
      ]),
    ).toEqual(["2:beach"]);
  });
});

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><g id="face"><g id="happy"><rect/></g><g id="sad"><rect/></g></g></svg>';

describe("every way a script names the asset (I-2084)", () => {
  it.each([
    ["a filtered picture, on its base name", scene("[[show portrait beach:happy]]", "Hello."), ["1:beach"]],
    ["one name of several", scene("[[show portrait beach + sea]]", "Hello."), ["1:beach"]],
    ["a typed definition value", ["define filteredimage.dusk {", "  image = image.beach", "}", ""], ["1:beach"]],
    ["a bare definition value", ["define layeredimage.shore {", "  assets = { beach }", "}", ""], ["1:beach"]],
    ["a Luau expression", ["function f()", "  return image.beach.src", "end", ""], ["1:beach"]],
    ["a character's avatar", ["define character.ava {", '  avatar = "beach"', "}", ""], ["1:beach"]],
  ] as const)("warns on %s", (_, lines, expected) => {
    const files = [
      asset("Assets/Backdrops/beach.svg", "image", { text: SVG }),
      asset("Assets/Portraits/beach.svg", "image", { text: SVG }),
      asset("Assets/Backdrops/sea.png"),
    ];
    expect(warnedIn(lines, files)).toEqual(expected);
  });

  it("warns on a layout's image and on a style's", () => {
    const lines = ["layout hud {", '  image "beach"', "}", "define style.card {", '  image = "beach"', "}", ""];
    expect(warnedIn(lines, BEACHES)).toEqual(["1:beach", "4:beach"]);
  });

  it("warns on a picture whose base file is doubled and has layer files beside it", () => {
    const lines = scene("[[show portrait ava]]", "Hello.");
    const files = [
      asset("Assets/Portraits/ava.png"),
      asset("Assets/Backdrops/ava.png"),
      asset("Assets/Portraits/ava face.happy.png", "image", { name: "ava face" }),
      asset("Assets/Portraits/ava face.sad.png", "image", { name: "ava face" }),
    ];
    const program = programOf(compilerOf(lines, files));
    expect(marked(program, lines)).toEqual(["1:ava"]);
    expect(collisionsOn(program, MAIN)[0].message.value).toContain("`ava` (image) is provided");
    for (const { uri } of files) expect(collisionsOn(program, uri)).toEqual([]);
  });

  it("warns on a portrait two folders provide, and on one a folder and a file provide", () => {
    const lines = scene("[[show portrait mia]]", "Hello.");
    const folder = asset("assets/heroes/mia/90 body.png");
    expect(warnedIn(lines, [folder, asset("assets/npcs/mia/90 body.png")])).toEqual(["1:mia"]);
    expect(warnedIn(lines, [folder, asset("assets/mia.png")])).toEqual(["1:mia"]);
  });

  it("does not warn on a name the author's own definition answers instead of the files", () => {
    const lines = [
      "define layeredimage.beach {",
      "  assets = { sea }",
      "}",
      "define filteredimage.dusk {",
      "  image = image.sea",
      "}",
      ...scene("[[show backdrop beach]]", "[[show backdrop dusk]]", "Hello."),
    ];
    const files = [
      ...BEACHES,
      asset("Assets/Backdrops/dusk.png"),
      asset("Assets/Portraits/dusk.png"),
      asset("Assets/Backdrops/sea.png"),
    ];
    expect(warnedIn(lines, files)).toEqual([]);
  });
});

describe("the reference warning across compiles (I-2084)", () => {
  it("follows the files as a second one appears and goes, with the script untouched", () => {
    const lines = scene("[[show backdrop beach]]", "Hello.");
    const compiler = compilerOf(lines, [BACKDROP]);
    expect(marked(programOf(compiler), lines)).toEqual([]);
    compiler.addFile({ file: PORTRAIT });
    expect(marked(programOf(compiler), lines)).toEqual(["1:beach"]);
    const third = asset("Assets/Extras/beach.jpg");
    compiler.addFile({ file: third });
    expect(collisionsOn(programOf(compiler), MAIN)[0].relatedInformation).toHaveLength(3);
    compiler.removeFile({ file: third });
    compiler.removeFile({ file: PORTRAIT });
    expect(marked(programOf(compiler), lines)).toEqual([]);
  });

  it("moves between the script and the first file as the last reference goes and returns", () => {
    const compiler = compilerOf(scene("[[show backdrop beach]]", "Hello."), BEACHES);
    const places = () => {
      const program = programOf(compiler);
      return [MAIN, ...BEACHES.map((file) => file.uri)].filter((uri) => collisionsOn(program, uri).length > 0);
    };
    const retype = (version: number, line: string) =>
      compiler.updateDocument({
        textDocument: { uri: MAIN, version },
        contentChanges: [{ range: { start: { line: 1, character: 0 }, end: { line: 1, character: 100 } }, text: line }],
      });
    expect(places()).toEqual([MAIN]);
    retype(2, "  Goodbye.");
    expect(places()).toEqual([BACKDROP.uri]);
    retype(3, "  [[show backdrop beach]]");
    expect(places()).toEqual([MAIN]);
  });
});

describe("a doubled name that an `override` or `replace` changes (I-396)", () => {
  const THEMES = [asset("Assets/Music/theme.mp3", "audio"), asset("Assets/Sounds/theme.wav", "audio")];
  const FOLDERS = [asset("assets/heroes/mia/90 body.png"), asset("assets/npcs/mia/90 body.png")];
  const FILES = [...BEACHES, ...THEMES, ...FOLDERS];
  const USED = scene("[[show backdrop beach]]", "((play music theme))", "[[show portrait mia]]", "Hello.");
  const UNUSED = scene("Hello.");

  const reported = (program: any) =>
    [MAIN, ...FILES.map((file) => file.uri)].flatMap((uri) => collisionsOn(program, uri).map((warning) => ({ uri, ...warning })));
  const entriesOf = (program: any) => {
    const { image, audio, layeredimage } = program.context;
    return [image.beach, audio.theme, layeredimage.mia];
  };
  const notes = (program: any) => entriesOf(program).map((entry) => entry.note);
  const sources = (program: any) => entriesOf(program).map(({ uri, src, assets }) => ({ uri, src, assets }));
  const noted = (word: string, target: string, note = "x") => [`${word} ${target} {`, `  declare note = "${note}"`, "}", ""];

  const TARGETS = [
    ["image.beach", ["x", undefined, undefined]],
    ["audio.theme", [undefined, "x", undefined]],
    ["layeredimage.mia", [undefined, undefined, "x"]],
    ["image", ["x", undefined, undefined]],
    ["audio", [undefined, "x", undefined]],
    ["layeredimage", [undefined, undefined, "x"]],
  ] as const;
  const BLOCKS = TARGETS.flatMap(([target, applied]) =>
    (target.includes(".") ? ["override", "replace"] : ["override"]).map((word) => [word, target, applied] as const),
  );

  it("is reported in three places while the script shows each name once", () => {
    const program = programOf(compilerOf(USED, FILES));
    expect(marked(program, USED)).toEqual(["1:beach", "2:theme", "3:mia"]);
    expect(reported(program)).toHaveLength(3);
    expect(reported(programOf(compilerOf(UNUSED, FILES)))).toHaveLength(3);
  });

  it.each(BLOCKS)("is reported as without `%s %s`, and the block applies", (word, target, applied) => {
    for (const lines of [USED, UNUSED]) {
      const plain = programOf(compilerOf(lines, FILES));
      const program = programOf(compilerOf([...lines, ...noted(word, target)], FILES));
      expect(reported(program)).toEqual(reported(plain));
      expect(sources(program)).toEqual(sources(plain));
      expect(notes(program)).toEqual(applied);
    }
  });

  it.each(BLOCKS)("keeps its report as `%s %s` is added, changed and removed", (word, target, applied) => {
    for (const lines of [USED, UNUSED]) {
      const compiler = compilerOf(lines, FILES);
      const before = programOf(compiler);
      let version = 1;
      let end = lines.length - 1;
      const retype = (block: readonly string[]) => {
        version += 1;
        compiler.updateDocument({
          textDocument: { uri: MAIN, version },
          contentChanges: [
            { range: { start: { line: lines.length - 1, character: 0 }, end: { line: end, character: 0 } }, text: block.join("\n") },
          ],
        });
        end = lines.length - 1 + Math.max(block.length - 1, 0);
        const program = programOf(compiler);
        const fresh = programOf(compilerOf([...lines.slice(0, -1), ...(block.length ? block : [""])], FILES));
        expect(program.context).toEqual(fresh.context);
        expect(reported(program)).toEqual(reported(fresh));
        expect(reported(program)).toEqual(reported(before));
        return program;
      };
      expect(notes(retype(noted(word, target)))).toEqual(applied);
      expect(notes(retype(noted(word, target, "y")))).toEqual(applied.map((note) => note && "y"));
      expect(notes(retype([]))).toEqual([undefined, undefined, undefined]);
    }
  });

  it("is reported on a value that a block's body names", () => {
    const lines = ["define filteredimage.dusk {", "  image = image.sea", "}", "override filteredimage.dusk {", "  image = image.beach", "}", ""];
    const files = [...BEACHES, asset("Assets/Backdrops/sea.png")];
    expect(warnedIn(lines, files)).toEqual(["4:beach"]);
  });
});
