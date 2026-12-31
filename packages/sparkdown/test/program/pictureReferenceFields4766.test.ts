import { describe, expect, test } from "vitest";
import type { File } from "../../src/compiler/types/programTypes";
import type { RecordingContext } from "../corpus/recordedTests";
import { testCompiler } from "../engineUnderTest";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";

const lines = (...rows: string[]) => [...rows, ""].join("\n");

const PICTURES = [
  ["the plain picture", "image.mia", { $type: "image", $name: "mia" }],
  ["a picture with options", "image.mia:face.sad", { $type: "filteredimage", $name: "mia:face.sad" }],
] as const;

const SHOW = lines("function shown(...)", "  local parts = {}", "  for _, value in { ... } do", "    table.insert(parts, tostring(value))", "  end", '  return table.concat(parts, " ")', "end");

const IMAGES = lines("define image.mia {", '  src = "mia.png"', "}", "define image.sam {", '  src = "sam.png"', '  tag = "from sam"', "}");

const played = (definitions: string, reads: readonly string[], context: RecordingContext) => {
  const text = SHOW + IMAGES + definitions + lines("scene start", `  Holds {shown(${reads.map((read) => `tostring(${read})`).join(", ")})}.`, "end");
  const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
  expect(errorMessages).toEqual([]);
  return story.ContinueMaximally().trim();
};

describe.each(PICTURES)("%s takes the place of the whole value above it (I-4766)", (_label, picture, { $type, $name }) => {
  test("over the kind's default", (context) => {
    const definitions = lines("override character {", "  declare avatar = image.sam", "}", "define character.MIA {", `  avatar = ${picture}`, "}");
    const at = "character.MIA.avatar";
    expect(played(definitions, [`${at}["$type"]`, `${at}["$name"]`, `${at}.tag`], context)).toBe(`Holds ${$type} ${$name} nil.`);
  });

  test("over a table of the definition it is a kind of", (context) => {
    const definitions = lines("define hero {", "  art = { extra = 99 }", "}", "define hero.MIA {", `  art = ${picture}`, "}");
    const at = "hero.MIA.art";
    expect(played(definitions, [`${at}["$type"]`, `${at}["$name"]`, `${at}.extra`], context)).toBe(`Holds ${$type} ${$name} nil.`);
  });

  test("inside a table, over the same field above", (context) => {
    const definitions = lines("define hero {", "  art = { face = { extra = 99 }, size = 2 }", "}", "define hero.MIA {", `  art = { face = ${picture} }`, "}");
    const at = "hero.MIA.art";
    expect(played(definitions, [`${at}.face["$name"]`, `${at}.face.extra`, `${at}.size`], context)).toBe(`Holds ${$name} nil 2.`);
  });
});

const uri = "inmemory:///main.sd";

const svg = (name: string): File => ({
  uri: `inmemory:///assets/${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  src: `/src/${name}.svg`,
  data: `<svg xmlns="http://www.w3.org/2000/svg"><g data-name="face.happy default"/><g data-name="face.sad"/></svg>`,
});

describe.each(PICTURES)("%s written over a value read while the story runs needs no value from the run (I-4766)", (_label, picture, held) => {
  test.each([
    ["in an override", "MIA", "override character.MIA", "MIA"],
    ["in a definition made from another", "BASE", "define character.SUB as BASE", "SUB"],
  ])("%s", (_place, above, header, owner) => {
    const text =
      lines("function pick()", "  return image.sam", "end", `define character.${above} {`, "  avatar = pick()", "}") +
      lines(`${header} {`, `  avatar = ${picture}`, "}", "scene start", `  ${owner}: Hello.`, "end");
    const compiler = testCompiler();
    compiler.configure({
      files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown", text }, svg("mia"), svg("sam")],
    });
    const { program } = compiler.compile({ textDocument: { uri } });
    expect(program.runtimeLines?.["character"]?.[owner]).toBeUndefined();
    expect(program.context?.["character"]?.[owner]?.avatar).toEqual(held);
  });
});
