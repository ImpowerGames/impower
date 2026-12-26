import { describe, expect, test } from "vitest";
import { talkingPortrait, talkScript } from "@impower/sparkdown/test/morph/fixtures";
import { createHarness, flattenMessages } from "./harness/uiTestHarness";

const LIDS = `define morph.lids_blink {
  blend = "cut"
  keyframes {
    (from) {
      lids {
        state = "off"
      }
    }
    (50%) {
      lids {
        state = "on"
      }
    }
    (to) {
      lids {
        state = "off"
      }
    }
  }
}
`;

const svg = { uri: "inmemory:///bunny.svg", type: "image", name: "bunny", ext: "svg", data: talkingPortrait() } as any;
const png = (name: string) => ({ uri: `inmemory:///${name}.png`, type: "image", name, ext: "png", src: `/src/${name}.png` }) as any;

const kit = (assets: string) => `define layeredimage.kit {\n  assets = {\n${assets}  }\n}\n`;

async function written(source: string, assets: any[]) {
  const harness = createHarness(source, 0, { assets });
  const logged: [string, string][] = [];
  (harness.game as any)._context.system.log = (message: unknown, severity: string) => logged.push([String(message), severity]);
  await harness.ready;
  await harness.preview(source.split("\n").findIndex((line) => line.includes("Line one.")));
  await new Promise((resolve) => setTimeout(resolve, 200));
  const messages = flattenMessages(harness.messages);
  const writes = messages.filter(
    (message: any) =>
      message?.method === "ui/write-image" && message.params.target === "portrait" && message.params.instructions[0]?.content?.morph,
  );
  return {
    contents: writes.map((write: any) => write.params.instructions[0].content),
    artifacts: messages.filter((message: any) => message?.method === "morph/artifact").map((message: any) => message.params),
    warnings: logged.filter(([, severity]) => severity === "warning").map(([message]) => message),
  };
}

describe("an SVG layer keeps its own morphs inside a picture its own morph drives (#2632)", () => {
  const scene = `scene start\n  HERO:\n    [[show portrait kit]]\n    Line one.\n    Line two.\nend\n`;

  test("an image write carries the picture's plays and the SVG layer's plays, and no conflict warning", async () => {
    const source = `${LIDS}\n${talkScript()}\n${kit('    ["face"] = image.bunny,\n    ["lids.on"] = image.lid_file,\n')}\n${scene}`;
    const { contents, artifacts, warnings } = await written(source, [svg, png("lid_file")]);
    const content = contents.at(-1);
    const plays = content.morph.plays;
    expect(plays.map((play: any) => [play.morph, play.ref.image, play.layer])).toEqual([["lids_blink", "kit", 0]]);
    const files = plays[0].picture.files;
    expect(files.map((file: any) => [file.src, file.plays?.map((play: any) => [play.morph, play.ref.image])])).toEqual([
      [expect.stringMatching(/^data:image\/svg\+xml,/), [["talk", "bunny"]]],
      ["/src/lid_file.png", undefined],
    ]);
    expect(files.map((file: any) => file.layer)).toEqual([0, undefined]);
    const keys = [plays[0].ref.key, files[0].plays[0].ref.key];
    for (const key of keys) {
      expect(artifacts.filter((params: any) => params.key === key)).toHaveLength(1);
    }
    expect(warnings).toEqual([]);
  });

  test("an SVG layer hidden at rest keeps its own plays while the picture's morph plays", async () => {
    const source = `${LIDS}\n${talkScript()}\n${kit('    ["base"] = image.base_file,\n    ["lids.on"] = image.bunny,\n')}\n${scene}`;
    const { contents, warnings } = await written(source, [svg, png("base_file")]);
    const plays = contents.at(-1).morph.plays;
    expect(plays.map((play: any) => [play.morph, play.ref.image])).toEqual([["lids_blink", "kit"]]);
    expect(plays[0].picture.files.map((file: any) => [file.plays?.map((play: any) => play.morph), file.layer])).toEqual([
      [undefined, undefined],
      [["talk"], undefined],
    ]);
    expect(warnings).toEqual([]);
  });

  test("an SVG layer hidden at rest that belongs to another character carries no speech morph on someone else's line", async () => {
    const characters = `define character.mia {\n  name = "MIA"\n}\n\ndefine character.bunny {\n  name = "BUNNY"\n}\n`;
    const talk = `define morph.talk {\n  blend = "cut"\n  default = true\n  keyframes {\n    (from) {\n      mouth {\n        state = "closed"\n      }\n    }\n    (50%) {\n      mouth {\n        state = "open"\n      }\n    }\n    (to) {\n      mouth {\n        state = "closed"\n      }\n    }\n  }\n  timing {\n    trigger = "speech"\n    duration = 0.16\n  }\n}\n`;
    const on = (speaker: string) =>
      `${characters}\n${LIDS}\n${talk}\n${kit('    ["base"] = image.base_file,\n    ["lids.on"] = image.bunny,\n')}\nscene start\n  ${speaker}:\n    [[show portrait kit]]\n    Line one.\n    Line two.\nend\n`;
    const ownPlays = async (speaker: string) => {
      const { contents } = await written(on(speaker), [svg, png("base_file")]);
      const plays = contents.at(-1).morph.plays;
      expect(plays.map((play: any) => [play.morph, play.ref.image])).toEqual([["lids_blink", "kit"]]);
      return plays[0].picture.files.map((file: any) => file.plays?.map((play: any) => play.morph));
    };
    expect(await ownPlays("MIA")).toEqual([undefined, undefined]);
    expect(await ownPlays("BUNNY")).toEqual([undefined, ["talk"]]);
  });

  test("an SVG used in two slots of a picture gives each slot its own CSS layer", async () => {
    const source = `${LIDS}\n${talkScript()}\n${kit('    ["left"] = image.bunny,\n    ["right"] = image.bunny,\n    ["lids.on"] = image.lid_file,\n')}\n${scene}`;
    const { contents } = await written(source, [svg, png("lid_file")]);
    const files = contents.at(-1).morph.plays[0].picture.files;
    expect(files.map((file: any) => [file.plays?.map((play: any) => play.morph), file.layer])).toEqual([
      [["talk"], 0],
      [["talk"], 1],
      [undefined, undefined],
    ]);
  });

  test("two overlapping picture morphs stay off with a warning, and the SVG layer keeps its own morph", async () => {
    const twin = LIDS.replace("define morph.lids_blink {", "define morph.lids_wink {");
    const source = `${LIDS}\n${twin}\n${talkScript()}\n${kit('    ["face"] = image.bunny,\n    ["lids.on"] = image.lid_file,\n')}\n${scene}`;
    const { contents, warnings } = await written(source, [svg, png("lid_file")]);
    expect(contents.at(-1).morph.plays.map((play: any) => [play.morph, play.ref.image, play.layer, play.picture])).toEqual([["talk", "bunny", 0, undefined]]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("`kit`");
  });

  test("a morph that fits both the picture and its SVG layer plays once at each level", async () => {
    const mouth = `define morph.chew {\n  blend = "cut"\n  keyframes {\n    (from) {\n      mouth {\n        state = "open"\n      }\n    }\n    (to) {\n      mouth {\n        state = "closed"\n      }\n    }\n  }\n}\n`;
    const source = `${mouth}\n${kit('    ["face"] = image.bunny,\n    ["mouth.open"] = image.open_file,\n    ["mouth.closed default"] = image.closed_file,\n')}\n${scene}`;
    const { contents, warnings } = await written(source, [svg, png("open_file"), png("closed_file")]);
    const plays = contents.at(-1).morph.plays;
    expect(plays.map((play: any) => [play.morph, play.ref.image])).toEqual([["chew", "kit"]]);
    expect(plays[0].picture.files[0].plays.map((play: any) => [play.morph, play.ref.image])).toEqual([["chew", "bunny"]]);
    expect(warnings).toEqual([]);
  });
});
