import { describe, expect, test, vi } from "vitest";
import { hud, playAndSearch, reportPictures, style, type Styled } from "./harness/playAndSearch";
import { type Harness, next, start, ui } from "./harness/showings";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const { story, read } = playAndSearch(["emblem", "crest", "lamp", "left", "right"]);

const EMBLEM = hud("emblem { image }", "crest { image }");

const SIDES = hud("left { emblem { image } }", "right { emblem { image } }", "crest { image }");

const DAY = `(>> emblem) { image = "DAY" }`;

const day: Styled = (path) => (path.endsWith("/emblem") ? "DAY" : undefined);

const dusk =
  (condition: string, where = "/emblem", otherwise: string | undefined = "DAY"): Styled =>
  (path, holds) =>
    path.endsWith("/emblem") ? (path.endsWith(where) && holds(condition) ? "DUSK" : otherwise) : undefined;

const OPEN = "[[open hud]] One.";

describe("`@showing` of an element whose style sets its picture answers while a route is searched as it does in play (I-5115)", () => {
  test.each<[string, string, string[], Styled, string[][]]>([
    ["a hide", `${style(DAY)}${EMBLEM}`, [OPEN, "[[hide emblem]] Two.", "Three."], day, [["emblem"], [], []]],
    ["a hide of an inline picture", hud("emblem #image=DAY { image }"), [OPEN, "[[hide emblem]] Two.", "Three."], day, [["emblem"], [], []]],
    ["a `show` that names no picture, after a hide", `${style(DAY)}${EMBLEM}`, [OPEN, "[[hide emblem]] Two.", "[[show emblem]] Three."], day, [["emblem"], [], []]],
    ["a `show` that names no picture, with no hide", `${style(DAY)}${EMBLEM}`, [OPEN, "[[show emblem]] Two."], day, [["emblem"], ["emblem"]]],
    ["a picture shown after a hide", `${style(DAY)}${EMBLEM}`, [OPEN, "[[hide emblem]] Two.", "[[show emblem NIGHT]] Three."], day, [["emblem"], [], ["emblem"]]],
    ["a hide of one of two", `${style(DAY)}${SIDES}`, [OPEN, "[[hide emblem#1]] Two.", "[[hide emblem#0]] Three."], day, [["emblem", "left", "right"], ["emblem", "left"], []]],
    ["a `show` that names no picture, after a picture for both and a hide of one", `${style(DAY)}${SIDES}`, [OPEN, "[[show emblem NIGHT]] [[hide emblem#0]] Two.", "[[show emblem]] Three."], day, [["emblem", "left", "right"], ["emblem", "right"], ["emblem", "right"]]],
    ["a hide that a `#clear` takes back", `${style(DAY)}${hud("emblem #clear { image }")}`, [OPEN, "[[hide emblem]] Two.", "Three.", "[[show emblem]] Four."], day, [["emblem"], [], ["emblem"], ["emblem"]]],
    ["a layout that closes and opens again", `${style(DAY)}${EMBLEM}`, [OPEN, "[[hide emblem]] Two.", "[[close hud]] Three.", "[[open hud]] Four."], day, [["emblem"], [], [], ["emblem"]]],
  ])("%s", async (_, declared, lines, styled, names) => {
    expect(await read(declared, lines, styled)).toEqual({ play: names, search: names });
  });

  const WHEN_CREST = style(DAY, `(@showing(crest)) { (>> emblem) { image = "DUSK" } }`);

  const WHEN_KIM = style(DAY, `(@speaker(KIM)) { (>> emblem) { image = "DUSK" } }`);

  const LEFT_WHEN_CREST = style(DAY, `(@showing(crest)) { (>> left > emblem) { image = "DUSK" } }`);

  const ONLY_CREST = style(`(@showing(crest)) { (>> emblem) { image = "DUSK" } }`);

  test.each<[string, string, string[], Styled, string[][]]>([
    [
      "starts to hold on a later line",
      `${WHEN_CREST}${EMBLEM}`,
      [OPEN, "[[hide emblem]] Two.", "[[show crest NIGHT]] Three.", "Four.", "[[hide emblem]] Five."],
      dusk("showing:crest"),
      [["emblem"], [], ["emblem", "crest"], ["emblem", "crest"], ["crest"]],
    ],
    [
      "starts to hold on the first line, which hides it",
      `${WHEN_CREST}${EMBLEM}`,
      ["[[open hud]] [[show crest NIGHT]] [[hide emblem]] One.", "Two."],
      dusk("showing:crest"),
      [["emblem", "crest"], ["emblem", "crest"]],
    ],
    [
      "stops holding on the line of the hide",
      `${WHEN_KIM}${EMBLEM}`,
      [OPEN, "KIM: Two.", "[[hide emblem]] Three.", "[[hide emblem]] Four."],
      dusk("speaker:KIM"),
      [["emblem"], ["emblem"], ["emblem"], []],
    ],
    [
      "is tested by one of two",
      `${LEFT_WHEN_CREST}${SIDES}`,
      [OPEN, "[[hide emblem]] Two.", "[[show crest NIGHT]] Three."],
      dusk("showing:crest", "/left/emblem"),
      [["emblem", "left", "right"], [], ["emblem", "crest", "left"]],
    ],
    [
      "stops holding, with no other picture to draw",
      `${ONLY_CREST}${EMBLEM}`,
      [OPEN, "[[show crest NIGHT]] [[show emblem NIGHT]] Two.", "[[show emblem NIGHT]] Three.", "[[hide crest]] Four."],
      dusk("showing:crest", "/emblem", ""),
      [[], ["emblem", "crest"], ["emblem", "crest"], []],
    ],
  ])("a condition that the style tests ends what a line did, when it %s", async (_, declared, lines, styled, names) => {
    const { play, search } = await read(declared, lines, styled);
    expect(play).toEqual(names);
    expect(search).toEqual(names);
  });

  test("a condition that stops and starts again on the previewed line ends what an earlier line did", async () => {
    const declared = `${style(DAY, `(>> crest) { image = "NIGHT" }`, `(@showing(emblem)) { (>> crest) { image = "DUSK" } }`)}${EMBLEM}`;
    const lines = [OPEN, "[[show crest DAY]] Two.", "[[hide emblem]] Three.", "[[show emblem DAY]] Four."];
    const source = story(declared, lines);
    const styled: Styled = (path, holds) => (path.endsWith("/crest") ? (holds("showing:emblem") ? "DUSK" : "NIGHT") : day(path, holds));
    const crest = (h: Harness): string[] => {
      const [id] = ui(h).findIds("crest");
      return ui(h).image.shownIn(ui(h).state.styleImage?.[id]?.shows ?? [])?.assets ?? [];
    };
    const play = await start(source);
    const told = new Map<string, string>();
    await reportPictures(play, styled, told);
    for (let beat = 1; beat < lines.length; beat += 1) {
      await next(play);
      await reportPictures(play, styled, told);
    }
    const line = source.split("\n").indexOf(`  ${lines[3]}`);
    const preview = createHarness(source, line, {
      reactive: true,
      autoOpenAll: false,
      connect: false,
      beforeConnect: (game) => {
        game.context.system.composeBeats = true;
      },
    });
    preview.game.setStartFrom({ file: MAIN_URI, line });
    preview.game.simulate();
    expect(preview.game.simulation).toBe("success");
    await preview.reconnect();
    await preview.preview(line);
    await flushMicrotasks(25);
    await reportPictures(preview, styled, new Map());
    expect({ play: crest(play), preview: crest(preview) }).toEqual({ play: ["DUSK"], preview: ["DUSK"] });
  });

  test("a hidden picture does not count on the line that closes its layout", async () => {
    const declared = `${style(DAY)}${EMBLEM}layout desk {\n  lamp { image }\n}\ndefine style.desk {\n  (@showing(emblem)) { (>> lamp) { image = "DUSK" } }\n}\n`;
    const lines = [OPEN, "[[open desk]] [[hide emblem]] Two.", "[[show lamp NIGHT]] Three.", "[[close hud]] Four.", "Five."];
    const names = [["emblem"], [], ["lamp"], ["lamp"], ["lamp"]];
    const styled: Styled = (path, holds) => (path.endsWith("/lamp") ? (holds("showing:emblem") ? "DUSK" : "") : day(path, holds));
    expect(await read(declared, lines, styled)).toEqual({ play: names, search: names });
  });
});
