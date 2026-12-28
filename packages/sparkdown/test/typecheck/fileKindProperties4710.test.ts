import { describe, expect, test } from "vitest";
import { inScene, reports, STRICT } from "./typeReports";
import { lines } from "./undeclaredPropertyReports";

const FILES = { "inmemory:///theme.mp3": "", "inmemory:///intro.mp4": "", "inmemory:///serif.ttf": "" };
const KINDS = [
  ["image", "portrait"],
  ["audio", "theme"],
  ["video", "intro"],
  ["font", "serif"],
] as const;
const DRAWN = lines("define image.drawn {", '  data = "<svg/>"', "}");

const inBothModes = async (text: string): Promise<string[]> => {
  const found = await reports(text, FILES);
  expect(await reports(STRICT + text, FILES)).toEqual(found);
  return found;
};

describe("a property that a file gives the definitions of its kind", () => {
  test.each(KINDS)("is known on a value typed %s", async (kind, file) => {
    const text = inScene(`& local held: ${kind} = ${kind}.${file}`, `Got {held.ext} {held.name} {held.uri} {${kind}.${file}.ext}.`);
    expect(await inBothModes(text)).toEqual([]);
  });

  test.each(KINDS)("is still reported when it is misspelt on a value typed %s", async (kind, file) => {
    const text = inScene(`& local held: ${kind} = ${kind}.${file}`, "Got {held.extt}.");
    expect(await inBothModes(text)).toEqual([`extt: Key \`extt\` not found in table \`${kind}\``]);
  });

  test("is known on an image when only pictures have it", async () => {
    const text = inScene("& local held: image = image.portrait", "& print(held.width, held.height, held.data, held.attribute_vocabulary, image.portrait.width)");
    expect(await inBothModes(text)).toEqual([]);
  });

  test.each(KINDS.slice(1))("is still reported on a value typed %s, and on its file, when only pictures have it", async (kind, file) => {
    const text = inScene(`& local held: ${kind} = ${kind}.${file}`, `& print(held.width, held.attribute_vocabulary, ${kind}.${file}.width)`);
    expect(await inBothModes(text)).toEqual([
      `width: Key \`width\` not found in table \`${kind}\``,
      `attribute_vocabulary: Key \`attribute_vocabulary\` not found in table \`${kind}\``,
      `width: Key \`width\` not found in table \`${file}\``,
    ]);
  });

  test("is still reported on an image when only sounds have it", async () => {
    const text = inScene("& local held: image = image.portrait", "Got {held.volume}.");
    expect(await inBothModes(text)).toEqual(["volume: Key `volume` not found in table `image`"]);
  });

  test("is known on a parameter, where a misspelt name is still reported", async () => {
    const text = lines("function show(picture: image)", "  print(picture.ext, picture.extt, image.portrait.ext)", "end") + inScene("& show(image.portrait)");
    expect(await inBothModes(text)).toEqual(["extt: Key `extt` not found in table `image`"]);
  });

  test("does not keep a definition that has no file from being given where the kind is asked for", async () => {
    const text = DRAWN + inScene("& local held: image = image.drawn", "& held = image.none", "& held = new image()", "Got {held.ext}.");
    expect(await inBothModes(text)).toEqual([]);
  });

  test("is still reported on a definition that has no file", async () => {
    expect(await inBothModes(DRAWN + inScene("Got {image.drawn.ext}."))).toEqual(["ext: Key `ext` not found in table `drawn`"]);
  });

  test("is still reported on a value of a kind that no file makes", async () => {
    const text = inScene("& local held: synth = synth.none", "Got {held.ext}.");
    expect(await inBothModes(text)).toEqual(["ext: Key `ext` not found in table `synth`"]);
  });

  test("is known inside a test for it, where a misspelt name is still reported", async () => {
    const text = inScene("& local held: image = image.portrait", "& if held.ext then print(held.ext:upper(), held.width) end", "& if held.ext then print(held.extt) end");
    expect(await inBothModes(text)).toEqual(["extt: Key `extt` not found in table `image`"]);
  });

  test("is still reported on a definition of another kind that names a file, when only pictures have it", async () => {
    const text = lines("define card {", '  src = ""', "}", "define card.ace {", `  src = "inmemory:///theme.mp3"`, "}") + inScene("Got {card.ace.ext} {card.ace.width}.");
    expect(await inBothModes(text)).toEqual(["width: Key `width` not found in table `ace`"]);
  });

  test("is still reported when a table given to `new` writes it", async () => {
    expect(await inBothModes(inScene('& local held = new image({ ext = "png" })', "Got {held.src}."))).toEqual(["ext: Cannot add property `ext` to image"]);
  });
});
