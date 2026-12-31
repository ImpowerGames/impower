import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";
import { coded, reportText } from "../reportText";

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
    ["asset-collision", "asset-collision-in-file"].includes(d.code),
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
    expect(reportText(warning)).toBe(
      coded("asset-collision", { name: "beach", type: "image", paths: "`Assets/Backdrops/beach.png`", path_last: "Assets/Portraits/beach.png" }),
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
    expect(reportText(warning)).toBe(
      coded("asset-collision-in-file", { name: "beach", type: "image", paths: "`Assets/Backdrops/beach.png`", path_last: "Assets/Portraits/beach.png" }),
    );
    expect(warning.relatedInformation.map((info: any) => info.location.uri)).toEqual([PORTRAIT.uri]);
    expect(collisionsOn(program, PORTRAIT.uri)).toEqual([]);
  });

  it("names all three files that share a name, once per reference", () => {
    const third = asset("Assets/Extras/beach.jpg");
    const lines = scene("[[show backdrop beach]]", "Hello.", "[[show portrait beach]]", "Bye.");
    const program = programOf(compilerOf(lines, [...BEACHES, third]));
    expect(marked(program, lines)).toEqual(["1:beach", "3:beach"]);
    const [warning] = collisionsOn(program, MAIN);
    expect(reportText(warning)).toBe(
      coded("asset-collision", {
        name: "beach",
        type: "image",
        paths: "`Assets/Backdrops/beach.png`, `Assets/Portraits/beach.png`",
        path_last: "Assets/Extras/beach.jpg",
      }),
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
    ["a listed definition value", ["define layeredimage.shore {", "  assets = { image.beach }", "}", ""], ["1:beach"]],
    ["no bare word, which names a variable", ["define layeredimage.shore {", "  assets = { beach }", "}", ""], []],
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
    const lines = ["layout hud {", '  image "beach"', "}", "override style.card {", '  image = "beach"', "}", ""];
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
    expect(collisionsOn(program, MAIN)[0].data.values).toMatchObject({ name: "ava", type: "image" });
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
      "  assets = { image.sea }",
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

const messageOf = (type: string, name: string, first: string, second: string) =>
  coded("asset-collision", { name, type, paths: `\`${first}\``, path_last: second });

const reports = (program: any, uris: readonly string[]) =>
  uris.flatMap((uri) =>
    collisionsOn(program, uri).map((collision) => ({
      uri,
      at: [collision.range.start.line, collision.range.start.character, collision.range.end.line, collision.range.end.character],
      message: reportText(collision),
    })),
  );

const retyped = (compiler: SparkdownCompiler, uri: string, before: readonly string[], after: readonly string[], version: number) => {
  compiler.updateDocument({
    textDocument: { uri, version },
    contentChanges: [
      {
        range: { start: { line: 0, character: 0 }, end: { line: before.length - 1, character: before.at(-1)!.length } },
        text: after.join("\n"),
      },
    ],
  });
  return programOf(compiler);
};

const lineInserted = (compiler: SparkdownCompiler, line: number, text: string | null, version: number) => {
  compiler.updateDocument({
    textDocument: { uri: MAIN, version },
    contentChanges: [
      { range: { start: { line, character: 0 }, end: { line: line + (text === null ? 1 : 0), character: 0 } }, text: text === null ? "" : `${text}\n` },
    ],
  });
  return programOf(compiler);
};

describe("a field read on the author's own variable (I-4030)", () => {
  const FILES: Record<string, readonly [File, File]> = {
    image: [BACKDROP, PORTRAIT],
    audio: [asset("Assets/Music/beach.mp3", "audio"), asset("Assets/Sounds/beach.wav", "audio")],
  };
  const pathOf = (file: File) => file.uri.slice(ROOT.length);
  const expected = (type: string, uri: string, at: readonly number[]) => ({
    uri,
    at,
    message: messageOf(type, "beach", pathOf(FILES[type]![0]), pathOf(FILES[type]![1])),
  });
  const check = (type: string, program: any) => reports(program, [MAIN, ...FILES[type]!.map((file) => file.uri)]);
  const onFirstFile = (type: string) => {
    const unused = check(type, programOf(compilerOf(scene("Hello."), FILES[type]!)));
    expect(unused.map(({ uri }) => uri)).toEqual([FILES[type]![0].uri]);
    return unused;
  };

  const TYPES = ["image", "audio"] as const;
  const LOCALS = [
    ["a scene's local", (t: string) => scene(`& local ${t} = { beach = 1 }`, `& local x = ${t}.beach`, "Hello.")],
    ["a scene's parameter", (t: string) => ["scene start", "  -> other(1)", "end", `scene other(${t})`, `  & local x = ${t}.beach`, "  Hello.", "end", ""]],
    ["a function's local", (t: string) => ["function f()", `  local ${t} = { beach = 1 }`, `  return ${t}.beach`, "end", ""]],
    ["a function's parameter", (t: string) => [`function f(${t})`, `  return ${t}.beach`, "end", ""]],
    ["a loop's variable", (t: string) => ["function f(list)", `  for _, ${t} in ipairs(list) do`, `    print(${t}.beach)`, "  end", "end", ""]],
    ["an outer function's local", (t: string) => ["function f()", `  local ${t} = { beach = 1 }`, "  return function()", `    return ${t}.beach`, "  end", "end", ""]],
  ] as const;

  it.each(TYPES.flatMap((type) => LOCALS.map(([what, lines]) => [what, type, lines(type)] as const)))(
    "leaves %s named `%s` alone, and still states the shared name on a file",
    (_, type, lines) => {
      expect(check(type, programOf(compilerOf(lines, FILES[type]!)))).toEqual(onFirstFile(type));
    },
  );

  it.each(TYPES)("warns on a plain `%s.beach`", (type) => {
    const lines = ["function f()", `  return ${type}.beach`, "end", ""];
    expect(check(type, programOf(compilerOf(lines, FILES[type]!)))).toEqual([expected(type, MAIN, [1, 15, 1, 20])]);
  });

  it.each(TYPES)("warns on `%s.beach` outside the function or before the line that has the local", (type) => {
    const lines = [
      "function f()",
      `  local ${type} = { beach = 1 }`,
      `  return ${type}.beach`,
      "end",
      "function g()",
      `  local x = ${type}.beach`,
      `  local ${type} = { beach = 1 }`,
      `  return ${type}.beach`,
      "end",
      "",
    ];
    expect(check(type, programOf(compilerOf(lines, FILES[type]!)))).toEqual([expected(type, MAIN, [5, 18, 5, 23])]);
  });

  it.each(
    TYPES.flatMap((type) => [
      [type, "function", ["function f()", `  return ${type}.beach`, "end", ""], `  local ${type} = { beach = 1 }`, [1, 15, 1, 20]] as const,
      [type, "scene", scene(`& local x = ${type}.beach`, "Hello."), `  & local ${type} = { beach = 1 }`, [1, 20, 1, 25]] as const,
    ]),
  )("follows a local named `%s` as it is typed into and deleted from a %s", (type, _, lines, local, at) => {
    const compiler = compilerOf(lines, FILES[type]!);
    const warned = [expected(type, MAIN, at)];
    expect(check(type, programOf(compiler))).toEqual(warned);
    expect(check(type, lineInserted(compiler, 1, local, 2))).toEqual(onFirstFile(type));
    expect(check(type, lineInserted(compiler, 1, null, 3))).toEqual(warned);
  });
});

describe("an authored image of a portrait folder's name (I-4011)", () => {
  const OTHER = `${ROOT}other.sd`;
  const FOLDER = asset("assets/heroes/mia/90 body.png");
  const SECOND = asset("assets/npcs/mia/90 body.png");
  const SRC = "https://example.com/mia.png";
  const DEFINE = ["define image.mia {", `  src = "${SRC}"`, "}", ""];
  const PLAIN = ["-- nothing here", ""];
  const USED = scene("[[show portrait mia]]", "Hello.");
  const UNUSED = scene("Hello.");
  const URIS = [MAIN, OTHER, FOLDER.uri, SECOND.uri, `${ROOT}assets/mia.png`];

  const project = (main: readonly string[], other: readonly string[], files: readonly File[]) =>
    compilerOf(main, [{ ...script(other.join("\n")), uri: OTHER, name: "other" }, ...files]);

  const isAuthored = (program: any) => {
    expect(program.context.image.mia.src).toBe(SRC);
    expect(program.context.layeredimage?.mia).toBeUndefined();
  };

  it.each([
    ["another script", USED, DEFINE],
    ["another script, with the name unused", UNUSED, DEFINE],
    ["the main script", [...DEFINE.slice(0, -1), ...USED], PLAIN],
    ["the main script, with the name unused", [...DEFINE.slice(0, -1), ...UNUSED], PLAIN],
  ] as const)("replaces the folder and reports nothing from %s", (_, main, other) => {
    for (const files of [[FOLDER], [FOLDER, SECOND]]) {
      const program = programOf(project(main, other, files));
      expect(reports(program, URIS)).toEqual([]);
      isAuthored(program);
    }
  });

  it.each([
    ["a folder and a file", [FOLDER, asset("assets/mia.png")], "image", ["assets/mia.png", "assets/heroes/mia/90 body.png"]],
    ["two folders", [FOLDER, SECOND], "layeredimage", ["assets/heroes/mia/90 body.png", "assets/npcs/mia/90 body.png"]],
  ] as const)("follows the definition as it comes and goes beside %s", (_, files, type, [first, second]) => {
    const compiler = project(USED, PLAIN, files);
    const warned = [{ uri: MAIN, at: [1, 18, 1, 21], message: messageOf(type, "mia", first, second) }];
    expect(reports(programOf(compiler), URIS)).toEqual(warned);
    const defined = retyped(compiler, OTHER, PLAIN, DEFINE, 2);
    expect(reports(defined, URIS)).toEqual([]);
    isAuthored(defined);
    expect(reports(retyped(compiler, OTHER, DEFINE, PLAIN, 3), URIS)).toEqual(warned);
  });
});
