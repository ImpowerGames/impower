import { describe, expect, test } from "vitest";
import { undeclaredKey } from "../missingNames";
import { compileTyped, newTypeChecks } from "./compiledTypes";
import { inScene, livingSession, reports, shown, STRICT, withoutUnused } from "./typeReports";
import { compilerOf, lines, MAIN } from "./undeclaredPropertyReports";

const LIMIT = 240_000;
const FILES = { "inmemory:///theme.mp3": "", "inmemory:///intro.mp4": "", "inmemory:///serif.ttf": "" };
const PICTURE = { uri: "inmemory:///portrait.png" };
const OF_EVERY_FILE = ["uri", "type", "name", "ext", "src", "version", "languageId"];

const lacking = (read: string, type: string, key: string) => `${read}: Type '${type}' does not have key '${key}'`;
const lackedBy = (read: string, member: string, type: string, key: string) => `${read}: Key '${key}' is missing from '${member}' in the type '${type}'`;
const perhapsNil = (read: string, type: string) => `${read}: Value of type '${type}' could be nil`;

const readOf = (types: string, value: string, ...body: string[]) => inScene(`& local either: ${types} = ${value}`, ...body);
const card = (type: string, value: string) => lines("define card {", `  media: ${type} = ${value}`, "}", "define card.ace {}");

const withoutPicture = async (text: string): Promise<string[]> => {
  const compiler = compilerOf({ [MAIN]: text });
  compiler.removeFile({ file: PICTURE });
  const { program } = await compileTyped(compiler, MAIN);
  return withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => shown(text, diagnostic));
};

describe("a property that every file gives, on a value of several kinds of files (I-4723)", { timeout: LIMIT }, () => {
  describe.each([
    ["with files of the kinds", FILES],
    ["without any", {}],
  ])("in a project %s", (_, files) => {
    const strictly = (text: string) => reports(STRICT + text, files);

    test.each(OF_EVERY_FILE)("`%s` is known", async (key) => {
      const text = readOf("video | audio", "audio.none", `Got {either.${key}}.`);
      expect(await strictly(text)).toEqual([]);
      expect(await reports(text, files)).toEqual([]);
    });

    test.each([
      ["a local", readOf("video | audio", "audio.none", "& print(either.ext, either.extt)")],
      ["a parameter", lines("function show(either: video | audio)", "  print(either.ext, either.extt)", "end") + inScene("& show(audio.none)")],
      ["a scene's parameter", lines("scene start", "  -> two(audio.none)", "end", "scene two(either: video | audio)", "  Got {either.ext} {either.extt}.", "end")],
      ["the result of a function", lines("function pick(): video | audio", "  return audio.none", "end") + inScene("& local either = pick()", "& print(either.ext, either.extt)")],
      ["an alias", lines("type Sound = audio", "type Media = video | Sound") + readOf("Media", "audio.none", "& print(either.ext, either.extt)")],
      ["a tested optional", readOf("(video | audio)?", "audio.none", "if either then", "  Got {either.ext} {either.extt}.", "end")],
      ["a test for it", readOf("video | audio", "audio.none", "if either.ext then", "  Got {either.ext} {either.extt}.", "end")],
      ["a loop", inScene("& local list: { video | audio } = { audio.none }", "for _, either in list do", "  Got {either.ext} {either.extt}.", "end")],
    ])("is known through %s, where a misspelt name is still reported", async (_place, text) => {
      expect(await strictly(text)).toEqual([lacking("either.extt", "audio | video", "extt")]);
    });

    test("is known on an item, in brackets, in a call and where it is written", async () => {
      const text = inScene("& local list: { video | audio } = { audio.none }", '& print(list[1].ext, list[1]["ext"], list[1].ext:upper())', '& list[1].ext = "ogg"');
      expect(await strictly(text)).toEqual([]);
    });

    test("is known on three and on four kinds", async () => {
      expect(await strictly(readOf("video | audio | font", "audio.none", "Got {either.ext}."))).toEqual([]);
      expect(await strictly(readOf("image | video | audio | font", "audio.none", "Got {either.ext} {either.extt}."))).toEqual([lacking("either.extt", "audio | font | image | video", "extt")]);
    });

    test("on an optional value, only the missing test is reported", async () => {
      expect(await strictly(readOf("(video | audio)?", "audio.none", "Got {either.ext}."))).toEqual([perhapsNil("either.ext", "(audio | video)?")]);
    });

    test("is known beside a table that has it", async () => {
      expect(await strictly(readOf("video | { ext: string }", '{ ext = "a" }', "Got {either.ext}."))).toEqual([]);
      const cue = lines("define cue {", '  ext = "a"', "}", "define cue.one {}");
      expect(await strictly(cue + readOf("video | cue", "cue.one", "Got {either.ext}."))).toEqual([]);
    });

    test.each([
      ["a map of texts", "video | { [string]: string }", '{ ext = "a" }'],
      ["a table whose metatable takes any name", "video | typeof(setmetatable({}, { __index = function(held, key: string) return key end }))", "audio.none :: any"],
      ["a kind of files joined with a table that has it", "video | (audio & { ext: string })", "audio.none :: any"],
    ])("is known beside %s", async (_member, types, value) => {
      expect(await strictly(readOf(types, value, "Got {either.ext}."))).toEqual([]);
    });

    test("can be written beside a map of texts", async () => {
      expect(await strictly(readOf("video | { [string]: string }", '{ ext = "a" }', '& either.ext = "b"'))).toEqual([]);
    });

    test.each([
      ["a definition's kind", lines("define cue {", "  level = 1", "}", "define cue.one {}"), "cue | video", "cue.one"],
      ["a kind of sound that no file makes", "", "audio | synth", "audio.none"],
      ["a text", "", "string | video", '"a"'],
      ["a number", "", "number | video", "1"],
      ["a table", "", "video | { b: string }", '{ b = "a" }'],
      ["a list", "", "video | {string}", '{ "a" }'],
    ])("is still reported beside %s that lacks it", async (_member, before, types, value) => {
      expect(await strictly(before + readOf(types, value, "Got {either.ext}."))).toEqual([lacking("either.ext", types, "ext")]);
      expect(await reports(before + readOf(types, value, "Got {either.ext}."), files)).toEqual([]);
    });

    test.each([
      ["several kinds", card("video | audio", "audio.none"), "video | audio"],
      ["several kinds, or nothing", card("(video | audio)?", "nil"), "video | audio"],
      ["one kind, where a definition writes a block over it", lines("define card {", "  media: video = video.none", "}", "define card.ace {", "  media { declare speed = 2 }", "}"), "video"],
      ["the sounds, by its first value", lines("define card {", "  media = audio.none", "}", "define card.ace {}"), "audio | layeredaudio | synth"],
    ])("is known in both modes through a property that holds %s", async (_held, text, table) => {
      const misspelt = `extt: ${undeclaredKey("extt", table, "ext")}`;
      const story = text + inScene("if card.ace.media then", "  Got {card.ace.media.ext} {card.ace.media.extt}.", "end");
      expect(await reports(story, files)).toEqual([misspelt]);
      expect(await strictly(story)).toEqual([misspelt]);
    });
  });
});

describe("a property that only some files give, on a value of several kinds of files (I-4723)", { timeout: LIMIT }, () => {
  const text = readOf("image | audio", "audio.none", "Got {either.width} {either.ext}.");
  const held = card("image | audio", "audio.none") + inScene("Got {card.ace.media.width} {card.ace.media.ext}.");

  test("is reported in `strict`, whether or not the project has a picture", async () => {
    const expected = [lacking("either.width", "audio | image", "width")];
    expect(await reports(STRICT + text)).toEqual(expected);
    expect(await withoutPicture(STRICT + text)).toEqual(expected);
    expect(await reports(STRICT + held)).toEqual([lacking("card.ace.media.width", "audio | image", "width")]);
    expect(await withoutPicture(STRICT + held)).toEqual([lacking("card.ace.media.width", "audio | image", "width")]);
  });

  test("is not reported in the default mode", async () => {
    for (const written of [text, held]) {
      expect(await reports(written)).toEqual([]);
      expect(await withoutPicture(written)).toEqual([]);
    }
  });

  test.each([
    ["a kind of sounds joined with a table that has it", "(audio & { width: number })"],
    ["a map of numbers", "{ [string]: number }"],
    ["a table with a metatable that has it", "typeof(setmetatable({ width = 1 }, {}))"],
  ])("is known on a picture beside %s", async (_member, other) => {
    const either = (kind: string) => STRICT + readOf(`${kind} | ${other}`, "audio.none :: any", "Got {either.width}.");
    expect(await reports(either("image"))).toEqual([]);
    expect(await withoutPicture(either("image"))).toEqual([]);
    expect((await reports(either("video"))).map((report) => report.split(" in the type ")[0])).toEqual(["either.width: Key 'width' is missing from 'video'"]);
  });

  test("is reported where one definition has it and the other kind lacks it", async () => {
    const chosen = inScene("& local either = if math.random() > 1 then image.portrait else audio.theme", "Got {either.width} {either.ext}.");
    expect(await reports(STRICT + chosen, FILES)).toEqual([lackedBy("either.width", "audio", "audio | image", "width")]);
  });
});

describe("edits around a value of several kinds of files (I-4723)", { timeout: LIMIT }, () => {
  test("the reports follow the written type and the definitions", async () => {
    const session = livingSession({ [MAIN]: STRICT + lines("define cue {", "  level = 1", "}", "define cue.one {}") + readOf("video | audio", "audio.none", "Got {either.ext}.") });
    expect((await session.step()).found).toEqual([]);
    session.edit(MAIN, "video | audio", "cue | audio");
    expect((await session.step()).found).toEqual([lacking("either.ext", "audio | cue", "ext")]);
    session.edit(MAIN, "  level = 1", '  ext = "a"');
    expect((await session.step()).found).toEqual([]);
    session.edit(MAIN, "either.ext", "either.extt");
    expect((await session.step()).found).toEqual([lacking("either.extt", "audio | cue", "extt")]);
  });

  test("the last picture of the project can be removed", async () => {
    const text = STRICT + readOf("image | audio", "audio.none", "Got {either.ext} {either.width}.");
    const compiler = compilerOf({ [MAIN]: text });
    const checks = newTypeChecks();
    const found = async () => withoutUnused((await compileTyped(compiler, MAIN, checks)).program.diagnostics?.[MAIN]).map((diagnostic) => shown(text, diagnostic));
    const expected = [lacking("either.width", "audio | image", "width")];
    expect(await found()).toEqual(expected);
    compiler.removeFile({ file: PICTURE });
    expect(await found()).toEqual(expected);
  });
});
