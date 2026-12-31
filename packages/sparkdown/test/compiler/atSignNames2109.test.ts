import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { stillExpected } from "../../src/compiler/diagnostics/messageFormatting";
import { filterImage } from "../../src/compiler/syntax/imageResolution";
import { getImageThing } from "../../src/compiler/syntax/imageResolution";
import { SparkdownWorkspace } from "../../src/workspace/classes/SparkdownWorkspace";
import { compileTyped } from "../typecheck/compiledTypes";
import { reportText } from "../reportText";

const LANGUAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../language");
const MAIN = "file:///proj/main.sd";
const IMAGE_URI = "file:///proj/images/mia@night.svg";
const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><g data-name="face.happy default" id="happy"/><g data-name="face.sad" id="sad"/><g data-name="hat.on" id="hat"/></svg>`;

const fileName = (uri: string) => SparkdownWorkspace.prototype.getFileName.call(SparkdownWorkspace.prototype, uri);

const configured = (text: string): SparkdownCompiler => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
      { uri: IMAGE_URI, type: "image", name: fileName(IMAGE_URI), ext: "svg", data: SVG },
    ],
  });
  return compiler;
};

const compile = (text: string): SparkProgram => configured(text).compile({ textDocument: { uri: MAIN } }).program;

const compileWithItsTypes = async (text: string): Promise<SparkProgram> => (await compileTyped(configured(text), MAIN)).program;

const messages = (program: SparkProgram) =>
  (program.diagnostics?.[MAIN] ?? []).map((d) => `${d.range.start.line}:${d.code ?? ""}: ${reportText(d)}`);

const drawn = (program: SparkProgram, type: string, name: string) =>
  decodeURIComponent(filterImage(program.context!, program.context?.[type]?.[name]).src ?? "");

const LOOK = `define filteredimage.mia@party {
  image = image.mia@night
  attributes = { "sad", "hat" }
}
`;

describe("@ inside names (#2109)", () => {
  it("names a project file thing@alternate.ext the image thing@alternate, in the web editor's and VS Code's URIs", () => {
    expect(fileName(IMAGE_URI)).toBe("mia@night");
    expect(fileName("file:///c%3A/proj/images/mia%40night.svg")).toBe("mia@night");
    expect(compile("").context?.["image"]?.["mia@night"]).toMatchObject({ $type: "image", $name: "mia@night" });
  });

  it.each([
    ["file:///proj/images/mia%40night.svg", "mia@day", "file:///proj/images/mia@day.svg"],
    ["file:///proj/images/a%40b%40c.svg", "day", "file:///proj/images/day.svg"],
    ["file:///proj/images/mia@night.svg", "mia@day", "file:///proj/images/mia@day.svg"],
    ["file:///proj/images/mia.layer.svg", "mia@day", "file:///proj/images/mia@day.layer.svg"],
  ])("renames %s to %s keeping only its extension", (uri, name, renamed) => {
    expect(SparkdownWorkspace.prototype.getRenamedUri.call(SparkdownWorkspace.prototype, uri, name)).toBe(renamed);
  });

  it("shows the image from a directive with and without options", () => {
    const program = compile(`scene start
  [[mia@night]]
  [[mia@night:sad]]
  [[mia@night:hat]]
end
`);
    expect(messages(program)).toEqual([]);
    const shown = (program.chunks?.table.directives ?? []).flatMap((directive) => directive.assets);
    expect(shown).toEqual(["mia@night", "mia@night:sad", "mia@night:hat"]);
    expect(program.context?.["filteredimage"]?.["mia@night:sad"]?.attributes).toEqual(["sad"]);
    expect(drawn(program, "filteredimage", "mia@night:sad")).toMatch(/id=['"]sad['"]/);
    expect(drawn(program, "filteredimage", "mia@night:sad")).not.toMatch(/id=['"]happy['"]/);
    expect(program.context?.["filteredimage"]?.["mia@night:hat"]?.attributes).toEqual(["hat"]);
  });

  it("resolves a named look built on the image, alone and in a composition", () => {
    const program = compile(`${LOOK}
scene start
  [[mia@party]]
  [[mia@party:happy]]
  [[mia@night + mia@party:hat]]
end
`);
    expect(messages(program)).toEqual([]);
    expect(program.context?.["filteredimage"]?.["mia@party"]?.image).toMatchObject({ $name: "mia@night" });
    const party = drawn(program, "filteredimage", "mia@party");
    expect(party).toMatch(/id=['"]sad['"]/);
    expect(party).toMatch(/id=['"]hat['"]/);
    expect(party).not.toMatch(/id=['"]happy['"]/);
    expect(program.chunks?.table.directives.filter((directive) => directive.assets.length > 1)).toEqual([
      { kind: "image", assets: ["mia@night", "mia@party:hat"], clauses: {} },
    ]);
    expect(program.sceneAssets?.["start"]?.image).toEqual(expect.arrayContaining(["mia@night", "mia@party"]));
  });

  it("reads image.thing@alternate in a struct body as a reference to the image", () => {
    const program = compile(`override style.card {
  background_image = image.mia@night
}

scene start
end
`);
    expect(messages(program)).toEqual([]);
    expect(program.context?.["style"]?.["card"]?.background_image).toEqual({ $type: "image", $name: "mia@night" });
  });

  it("keeps a longer path or a quoted reference in a struct body a string", () => {
    const program = compile(`override style.card {
  background_image = "image.mia@night.src"
  mask_image = "image.mia@night"
}

scene start
end
`);
    const card = program.context?.["style"]?.["card"];
    expect(typeof card?.background_image).toBe("string");
    expect(typeof card?.mask_image).toBe("string");
  });

  it("records each image's thing, the part of its name before the first @", () => {
    const program = compile(`${LOOK}
define filteredimage.mia_plain {
  image = image.mia@night
}
`);
    expect(program.imageThings).toMatchObject({ "mia@night": "mia", "mia@party": "mia", mia_plain: "mia_plain" });
    expect(program.imageThings?.["mia@night:sad"]).toBeUndefined();
    expect(compile("[[mia@night:sad]]").imageThings?.["mia@night:sad"]).toBe("mia");
    expect(getImageThing("raffles@confident@left")).toBe("raffles");
    expect(getImageThing("raffles")).toBe("raffles");
  });

  it.each(["nonstrict", "strict"])("type checks Luau code that uses @ names without a diagnostic in %s mode", async (mode) => {
    const program = await compileWithItsTypes(`---
title: At names
typecheck: ${mode}
---

${LOOK}
store word@count = 0

function count@all(text: string): number
  local seen@here = #text
  return seen@here + word@count
end

scene start
  & word@count = count@all("abc")
  & local look = image.mia@night
  & local party = filteredimage.mia@party
  [[mia@party]]
  The count is {word@count}.
end
`);
    expect(messages(program)).toEqual([]);
  });

  it.each([
    ["a doubled @", "define filteredimage.mia@@night {\n  image = image.mia@night\n}\n"],
    ["a trailing @", "define filteredimage.mia@ {\n  image = image.mia@night\n}\n"],
    ["a leading @", "define filteredimage.@mia {\n  image = image.mia@night\n}\n"],
    ["a doubled @ in an as parent", "define filteredimage.mia_look as mia@@night {\n}\n"],
    ["a doubled @ in a style header", "define style.card@@x {\n  opacity = 0.5\n}\n"],
  ])("explains the @ rule when a header holds %s", (_, header) => {
    const program = compile(`${header}\nscene start\nend\n`);
    const explained = messages(program).filter((message) => /: (?:invalid-define-|unread-(?:define|element)-header)/.test(message));
    expect(explained, messages(program).join("\n")).toHaveLength(1);
  });

  it.each([
    ["store mia@@night = 1", "'mia@@night' is not a name: a name may hold an '@' only between two letters, digits or '_'"],
    ["store mia@ = 1", "'mia@' is not a name: a name may hold an '@' only between two letters, digits or '_'"],
    ["store @night = 1", "got '@night': a name may hold an '@' only between two letters, digits or '_'"],
  ])("explains the @ rule for the malformed name in `%s`, not an attribute", (line, expected) => {
    const found = messages(compile(`${line}\n\nscene start\nend\n`));
    expect(found.some((message) => message.includes(expected)), found.join("\n")).toBe(true);
    expect(found.filter((message) => /attribute/i.test(message))).toEqual([]);
  });

  it.each([
    ["deleting", "return x@", "return x"],
    ["typing", "return x", "return x@"],
  ])("updates the @ rule's diagnostic after %s a stray @ in an open document", (_, before, after) => {
    const script = (line: string) => `store x = 1\nfunction mia@end()\n  ${line}\nend\nscene start\n  The value is {mia@end()}.\nend\n`;
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: script(before), version: 1, languageId: "sparkdown" }] });
    compiler.compile({ textDocument: { uri: MAIN } });
    const start = { line: 2, character: 2 };
    compiler.updateDocument({
      textDocument: { uri: MAIN, version: 2 },
      contentChanges: [{ range: { start, end: { line: 2, character: 2 + before.length } }, text: after }],
    } as never);
    const incremental = messages(compiler.compile({ textDocument: { uri: MAIN } }).program);
    expect(incremental).toEqual(messages(compile(script(after))));
    expect(incremental.some((message) => message.includes("'x@' is not a name"))).toBe(after.endsWith("@"));
  });

  it("keeps a function attribute and Luau's wording for a known attribute where a name belongs", () => {
    expect(messages(compile("@native function _f()\nend\n\nscene start\nend\n"))).toEqual([]);
    const found = messages(compile("store @native = 1\n\nscene start\nend\n"));
    expect(found.some((message) => message.includes("got 'native'")), found.join("\n")).toBe(true);
  });

  it("reads a reserved word after an @ as part of the name", async () => {
    const program = await compileWithItsTypes(`---
title: At names
typecheck: strict
---

store mia@end = 1
store mia@true = mia@end + 1

scene start
  & mia@end = mia@true + mia@end
end
`);
    expect(messages(program)).toEqual([]);
  });

  it("reads a reserved word before an @ as part of the name, as before an _", async () => {
    const program = await compileWithItsTypes(`---
title: At names
typecheck: strict
---

store end@x = 1

function function@x(): number
  local true@x = end@x + 1
  local local@x: number = true@x
  if local@x > 1 then
    return local@x
  end
  return true@x
end

function tally(): number
  local return@x = function@x()
  for i = 1, return@x do
    return@x = return@x + i
  end
  while return@x > 100 do
    return@x = return@x - 1
  end
  return return@x
end

scene start
  & end@x = tally()
  The tally is {end@x}.
end
`);
    expect(messages(program)).toEqual([]);
  });

  it("assigns to a declared continue@value", async () => {
    const program = await compileWithItsTypes(`---
title: At names
typecheck: strict
---

store continue@value = 0

function tally(): number
  continue@value = 3
  return continue@value
end

scene start
  Value {tally()}.
end
`);
    expect(messages(program)).toEqual([]);
  });

  it("records the thing of an image whose name is an object key such as __proto__", () => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [
        { uri: MAIN, type: "script", name: "main", ext: "sd", text: "scene start\n  [[__proto__]]\nend\n", version: 1, languageId: "sparkdown" },
        { uri: "file:///proj/images/__proto__.svg", type: "image", name: "__proto__", ext: "svg", data: SVG },
      ],
    });
    const things = compiler.compile({ textDocument: { uri: MAIN } }).program.imageThings!;
    expect(Object.hasOwn(things, "__proto__")).toBe(true);
    expect(Object.getOwnPropertyDescriptor(things, "__proto__")?.value).toBe("__proto__");
  });

  it.each(["show@é", "hide@é", "show_é", "animate@ü"])("shows an image named %s, whose part before the @ is a story command", (name) => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [
        { uri: MAIN, type: "script", name: "main", ext: "sd", text: `scene start\n  [[${name}]]\nend\n`, version: 1, languageId: "sparkdown" },
        { uri: `file:///proj/images/${name}.svg`, type: "image", name, ext: "svg", data: SVG },
      ],
    });
    const program = compiler.compile({ textDocument: { uri: MAIN } }).program;
    expect(messages(program)).toEqual([]);
    expect(program.context?.["image"]?.[name]).toBeDefined();
  });

  it("reads a class named with an @ whole, so the style of that name applies", () => {
    const program = compile(`override style.main {
  (>> card@night) {
    opacity = 0.5
  }
}

replace layout main {
  box.card@night
}

scene start
end
`);
    expect(messages(program)).toEqual([]);
    const layouts = JSON.stringify(program.layouts?.["main"] ?? program.context?.["layout"]?.["main"]);
    expect(Object.keys(JSON.parse(layouts)).filter((key) => !key.startsWith("$"))).toEqual(["box card@night"]);
  });

  it("keeps a stale name fix from editing part of an @ name", () => {
    expect(stillExpected("mio", 0, 3, "mio", "name")).toBe(true);
    expect(stillExpected("mio@night", 0, 3, "mio", "name")).toBe(false);
    expect(stillExpected("mia@mio", 4, 7, "mio", "name")).toBe(false);
    expect(stillExpected("mio @night", 0, 3, "mio", "name")).toBe(true);
  });

  it("still reports an unused function whose name is the part after another name's @", () => {
    const script = (other: string) => `function night()
end

function ${other}()
end

scene start
  & ${other}()
end
`;
    const unused = (other: string) => messages(compile(script(other))).filter((message) => message.includes("'night' is never used"));
    expect(unused("mia_night")).toHaveLength(1);
    expect(unused("mia@night")).toHaveLength(1);
  });

  it.each(["sparkdown.language-config.json", "sparkdown-luau.language-config.json"])("treats a whole @ name as one word in %s", (file) => {
    const config = JSON.parse(readFileSync(join(LANGUAGE_DIR, file), "utf8"));
    const word = new RegExp(config.wordPattern.pattern, `g${config.wordPattern.flags ?? ""}`);
    const words = (text: string) => text.match(word);
    expect(words("mia@night")).toEqual(["mia@night"]);
    expect(words("mia@_night mia_@night")).toEqual(["mia@_night", "mia_@night"]);
    expect(words("mia@_@night mia@_")).toEqual(["mia@_@night", "mia@_"]);
    expect(words("_@night _@_ _name@night")).toEqual(["_@night", "_@_", "_name@night"]);
    expect(words("_name name_")).toEqual(["_name", "name_"]);
    expect(words("mia@ @night")).toEqual(["mia", "night"]);
    expect(words("don't")).toEqual(["don't"]);
  });

  it("type checks an @ name as the value it holds", async () => {
    const program = await compileWithItsTypes(`---
title: At names
typecheck: strict
---

store word@count = 0

scene start
  & local label@text: string = word@count
end
`);
    expect(messages(program)).toEqual(["8:TypeMismatch: Expected this to be 'string', but got 'number'"]);
  });
});
