import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";
import { coded, reportText } from "../reportText";

const uri = "file:///project/main.sd";
const WARNING = 2;

const asset = (file: string, type: string): File => ({
  uri: `file:///project/assets/${file}`,
  type,
  name: file.split(".")[0]!,
  ext: file.split(".")[1]!,
  src: `/file:/local/assets/${file}`,
});

const FILES = [asset("mia.png", "image"), asset("song.mp3", "audio"), asset("clip.mp4", "video"), asset("face.ttf", "font")];
const BEEP = "define synth.beep {\n  volume = 1\n}\n";
const START = "scene start\n  Hello.\nend\n";

const compilerFor = (text: string, files: File[] = FILES) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri, name: "main", type: "script", ext: "sd", text: text + START, version: 1, languageId: "sparkdown" }, ...files],
  });
  return compiler;
};
const programOf = (compiler: SparkdownCompiler) => compiler.compile({ textDocument: { uri } }).program;
const compile = (text: string, files: File[] = FILES) => programOf(compilerFor(text, files));
const reported = (program: ReturnType<typeof compile>) =>
  (program.diagnostics?.[uri] ?? []).map((d) => ({
    range: `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character}`,
    severity: d.severity,
    message: reportText(d),
  }));

const typesIn = (value: unknown): unknown[] => {
  if (!value || typeof value !== "object") return [];
  const own = "$name" in value ? [(value as { $type?: unknown }).$type] : [];
  return [...own, ...Object.values(value).flatMap(typesIn)];
};

describe("a bare word in a define value that names no variable", () => {
  test.each(["mia", "song", "beep", "clip", "face", "nowhere"])("warns once on `%s`, whatever else has the name", (name) => {
    const places: [string, string, number, number][] = [
      ["a direct value", `define filteredimage.warm {\n  image = ${name}\n}\n`, 1, 10],
      ["a parenthesized value", `define filteredimage.warm {\n  image = (${name})\n}\n`, 1, 11],
      ["a list entry", `define layeredimage.stack {\n  assets = { ${name} }\n}\n`, 1, 13],
      ["a keyed entry", `define layeredimage.stack {\n  assets = { a = ${name} }\n}\n`, 1, 17],
      ["a nested block item", `define layeredimage.stack {\n  assets {\n    ${name}\n  }\n}\n`, 2, 4],
      ["a nested block's field", `define layeredimage.stack {\n  assets {\n    a = ${name}\n  }\n}\n`, 2, 8],
      ["a style's value", `override style.card {\n  pictures = ${name}\n}\n`, 1, 13],
      ["a style's list", `override style.card {\n  pictures = { ${name} }\n}\n`, 1, 15],
      ["a kind's defaults", `define creature {\n  look = ${name}\n}\n`, 1, 9],
      ["an override", `define creature { }\ndefine creature.goblin {\n  declare look = 1\n}\noverride creature.goblin {\n  look = ${name}\n}\n`, 5, 9],
    ];
    for (const [place, text, line, from] of places) {
      expect(reported(compile(text + BEEP)), place).toEqual([
        {
          range: `${line}:${from}-${line}:${from + name.length}`,
          severity: WARNING,
          message: coded("unresolved-variable", { name }),
        },
      ]);
    }
  });

  test("reads a character's avatar as the kind's default and warns on it (#3351)", () => {
    const program = compile("define character.mia {\n  avatar = mia_face\n}\n", [asset("mia_face.svg", "image")]);
    expect(reported(program)).toEqual([
      { range: "1:11-1:19", severity: WARNING, message: coded("unresolved-variable", { name: "mia_face" }) },
    ]);
    expect(program.context?.["character"]?.["mia"]?.avatar).toBe("");
  });
});

describe("the record of a define's value", () => {
  const PLACES = `define creature {
  usual = mia
}
define creature.goblin {
  direct = mia
  wrapped = (mia)
  list = { mia, song }
  keyed = { a = mia, b = 2 }
  nested {
    c = mia
    d = 3
    deep { mia }
  }
  typed = { image.mia, audio.song }
  one = image.mia
}
`;

  test("holds no reference without a kind", () => {
    const program = compile(PLACES);
    const { creature } = program.context!;
    expect(typesIn(creature)).toEqual(["creature", "creature", "image", "audio", "image"]);
    expect(typesIn(program.chunks?.tables?.structDefinitions?.["creature"]).filter((type) => !type)).toEqual([]);
    expect(creature!["$default"]).toEqual({ $type: "creature", $name: "$default" });
    expect(creature!["goblin"]).toEqual({
      $type: "creature",
      $name: "goblin",
      keyed: { b: 2 },
      nested: { d: 3 },
      typed: [
        { $type: "image", $name: "mia" },
        { $type: "audio", $name: "song" },
      ],
      one: { $type: "image", $name: "mia" },
    });
  });

  test("reads a variable with a literal starting value as that literal", () => {
    const program = compile(`store hp = 1\nconst face = "mia"\nstore pack = { 1 }\n${`define creature {
  usual = hp
}
define creature.goblin {
  declare direct = hp
  declare wrapped = (face)
  declare list = { hp, image.mia, face }
  declare keyed = { a = hp, b = 2 }
  declare nested {
    c = face
    deep { hp }
  }
  declare unknown = pack
  declare mixed = { hp, pack }
}
`}`);
    expect(reported(program)).toEqual([]);
    expect(program.context?.["creature"]).toEqual({
      $default: { $type: "creature", $name: "$default", usual: 1 },
      goblin: {
        $type: "creature",
        $name: "goblin",
        usual: 1,
        direct: 1,
        wrapped: "mia",
        list: [1, { $type: "image", $name: "mia" }, "mia"],
        keyed: { a: 1, b: 2 },
        nested: { c: "mia", deep: [1] },
      },
    });
  });

  test("reads a variable in an override, and drops the value an unread one replaces", () => {
    const program = compile(`const face = "mia"
store pack = { 1 }
define creature { }
define creature.goblin {
  declare look = "old"
  declare loot = "old"
  declare kept = "old"
}
override creature.goblin {
  look = face
  loot = pack
}
`);
    expect(reported(program)).toEqual([]);
    expect(program.context?.["creature"]?.["goblin"]).toEqual({
      $type: "creature",
      $name: "goblin",
      look: "mia",
      kept: "old",
    });
  });

  test.each([
    ["a direct value", "later", "7", "0", 0],
    ["a list with an unknown entry", "{ 1, later }", "{ 7 }", "{ 0 }", [0]],
    ["a nested block", "{ deep = later }", "{ deep = 7 }", "{ deep = 0 }", { deep: 0 }],
  ])("reads an unread variable as the kind's default and not as an older value, in %s", (_name, unread, older, usual, expected) => {
    const defined = (header: string, value: string) => `${header} {\n  size = ${value}\n}\n`;
    const up = defined("define creature.up", older);
    const places: Record<string, string> = {
      "a define": defined("define creature.goblin", unread),
      "an `as` child": up + defined("define creature.goblin as up", unread),
      "a grandchild": `${up}${defined("define creature.mid as up", unread)}define creature.goblin as mid { }\n`,
      "an override": defined("define creature.goblin", older) + defined("override creature.goblin", unread),
      "an override of an `as` child": up + defined("define creature.goblin as up", older) + defined("override creature.goblin", unread),
      "a replace": defined("define creature.goblin", older) + defined("replace creature.goblin", unread),
    };
    for (const [place, body] of Object.entries(places)) {
      const program = compile(`store hp = 1\nstore later = hp + 1\n${defined("define creature", usual)}${body}`);
      expect(reported(program), place).toEqual([]);
      expect(program.context?.["creature"]?.["goblin"]?.size, place).toEqual(expected);
    }
  });

  test("follows the last amendment of a child whose own value is unread", () => {
    const child = (value: string) => `store hp = 1
store later = hp + 1
define creature {
  size = 0
}
define creature.up {
  size = 7
}
define creature.goblin as up {
  size = ${value}
}
`;
    const size = (text: string) => compile(text).context?.["creature"]?.["goblin"]?.size;
    expect(size(`${child("later")}override creature.goblin {\n  size = 3\n}\n`)).toBe(3);
    expect(size(`${child("later")}replace creature.goblin {\n}\n`)).toBe(7);
  });

  test("shows the parent's value again once an edit removes the unread one", () => {
    const text = "store hp = 1\nstore later = hp + 1\ndefine creature { }\ndefine creature.up {\n  size = 7\n}\ndefine creature.goblin as up {\n  size = later\n}\n";
    const compiler = compilerFor(text);
    const size = () => programOf(compiler).context?.["creature"]?.["goblin"]?.size;
    expect(size()).toBeUndefined();
    compiler.updateDocument({
      textDocument: { uri, version: 2 },
      contentChanges: [{ range: { start: { line: 7, character: 0 }, end: { line: 7, character: 14 } }, text: "" }],
    } as never);
    expect(size()).toBe(7);
  });

  test("keeps a variable's value over the one the asset's file gives", () => {
    const text = `const url = "https://example.com/mia.png"\ndefine image.mia {\n  src = url\n}\n`;
    expect(compile(text).context?.["image"]?.["mia"]?.src).toBe("https://example.com/mia.png");
  });

  test("checks the type of a variable's literal as it checks the literal", () => {
    const text = (value: string) => `const wrong = 5\ndefine character.mia {\n  name = ${value}\n}\n`;
    const messages = (value: string) => reported(compile(text(value))).map(({ message }) => message);
    expect(messages("wrong")).toEqual(messages("5"));
  });

  test("follows an edit to the variable and none to the define", () => {
    const compiler = compilerFor("store hp = 1\ndefine creature { }\ndefine creature.goblin {\n  size = hp\n}\n");
    const size = () => programOf(compiler).context?.["creature"]?.["goblin"]?.size;
    const retype = (version: number, from: number, to: number, text: string) =>
      compiler.updateDocument({
        textDocument: { uri, version },
        contentChanges: [{ range: { start: { line: 0, character: from }, end: { line: 0, character: to } }, text }],
      } as never);
    expect(size()).toBe(1);
    retype(2, 11, 12, "2");
    expect(size()).toBe(2);
    retype(3, 11, 12, "{}");
    expect(size()).toBeUndefined();
    retype(4, 11, 13, "3");
    expect(size()).toBe(3);
  });

  test("keeps its context through an edit to a line of the story", () => {
    const text = "const size = 1\nstore later = size + 1\ndefine creature { }\ndefine creature.goblin {\n  size = size\n  list = { size, later }\n}\noverride creature.goblin {\n  size = later\n}\n";
    const compiler = compilerFor(text);
    const first = programOf(compiler).context?.["creature"];
    const builds = compiler.contextBaseBuilds;
    compiler.updateDocument({
      textDocument: { uri, version: 2 },
      contentChanges: [{ range: { start: { line: 11, character: 2 }, end: { line: 11, character: 7 } }, text: "Goodbye" }],
    } as never);
    expect(programOf(compiler).context?.["creature"]).toEqual(first);
    expect(compiler.contextBaseBuilds).toBe(builds);
  });
});
