import { describe, expect, test, vi } from "vitest";
import { hud, playAndSearch, reportPictures, style, type Styled } from "./harness/playAndSearch";
import { typed } from "./harness/reactiveDrivers";
import { type Harness, next, start, ui } from "./harness/showings";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const { story, read } = playAndSearch(["box", "emblem", "left", "right"]);

const OPEN = "[[open hud]] One.";

const DAY = `(>> emblem) { image = "DAY" }`;

const none: Styled = () => undefined;

const day: Styled = (path) => (path.endsWith("/emblem") ? "DAY" : undefined);

const BOX = hud(`box #clear { image "NIGHT" }`);

const LIVE_BOX = `store on = true\n${hud(`box #clear={on} { image "NIGHT" }`)}`;

const SLOT = hud("box #clear {", "  image", `  emblem { image "DAY" }`, "}");

const LIVE_SLOT = `store on = true\n${hud("box #clear={on} {", "  image", `  emblem { image "DAY" }`, "}")}`;

const TWO_BOXES = hud("left { box #clear { image } }", "right { box { image } }");

const TWO_EMBLEMS = `${style(DAY)}${hud("left { emblem #clear { image } }", "right { emblem { image } }")}`;

const limited = (mark: string) => `${style(DAY)}${hud(`left { emblem #speaker=KIM${mark} { image } }`, "right { emblem #clear { image } }")}`;

const shownIn = (h: Harness): string[] =>
  ui(h)
    .styleImages.styleImageElements()
    .filter((element: any) => element.name.split(" ")[0] === "emblem")
    .map((element: any) => ui(h).image.shownIn(ui(h).state.styleImage?.[element.id]?.shows ?? [])?.assets?.[0] ?? "");

describe("`@showing` answers while a route is searched as it does in play when saved pictures look the same (I-5172)", () => {
  test.each<[string, string, string[], Styled, string[][]]>([
    ["a layout that opens again", BOX, [OPEN, "[[close hud]] Two.", "[[open hud]] Three.", "Four."], none, [[], [], ["box"], []]],
    ["a layout that first opens on a later line", BOX, ["One.", "[[open hud]] Two.", "Three."], none, [[], ["box"], []]],
    ["a `show` without a picture, with a plain `#clear`", BOX, [OPEN, "Two.", "[[show box]] Three.", "Four."], none, [[], [], ["box"], []]],
    ["a `show` without a picture, with a computed `#clear`", LIVE_BOX, [OPEN, "Two.", "[[show box]] Three.", "Four."], none, [[], [], ["box"], []]],
    [
      "a `show` by number without a picture",
      hud("outer { box { image } }", `box #clear { image "NIGHT" }`),
      [OPEN, "Two.", "[[show box#0]] Three.", "Four."],
      none,
      [[], [], ["box"], []],
    ],
    [
      "an `animate` after a clear emptied one of two",
      TWO_BOXES,
      [OPEN, "[[show box NIGHT]] Two.", "Three.", "[[animate box with shake]] Four.", "Five."],
      none,
      [[], ["box", "left", "right"], ["box", "right"], ["box", "right"], ["box", "right"]],
    ],
    [
      "an `animate` after a clear took back the hide of one of two",
      TWO_EMBLEMS,
      [OPEN, "[[hide emblem]] Two.", "Three.", "[[animate emblem with shake]] Four.", "Five."],
      day,
      [["emblem", "left", "right"], [], ["emblem", "left"], ["emblem", "left"], ["emblem", "left"]],
    ],
    [
      "a picture shown while its layout is closed",
      `store off = false\n${hud("box { image }")}layout desk {\n  left {\n    emblem #clear={off} {\n      image\n      crest { image "DAY" }\n    }\n  }\n}\n`,
      [OPEN, "[[show emblem DUSK]] Two.", "[[open desk]] Three.", "Four."],
      none,
      [[], [], [], []],
    ],
    [
      "a `#clear` that one pass of a loop has",
      hud(
        `for n in {1, 2} do`,
        `  if n == 1 then`,
        `    left { box #clear={n == 1} { image "NIGHT" } }`,
        `  else`,
        `    right { box #clear={n == 1} { image "NIGHT" } }`,
        `  end`,
        `end`,
      ),
      ["One.", "[[open hud]] Two.", "Three.", "[[show box]] Four.", "Five."],
      none,
      [[], ["box", "right"], ["box", "right"], ["box", "left", "right"], ["box", "right"]],
    ],
    [
      "a hide on the line that opens the layout",
      SLOT,
      ["One.", "[[open hud]] [[hide box]] Two.", "Three."],
      none,
      [[], ["box", "emblem"], []],
    ],
    [
      "a hide on the line that opens the layout, with a computed `#clear`",
      LIVE_SLOT,
      ["One.", "[[open hud]] [[hide box]] Two.", "Three."],
      none,
      [[], ["box", "emblem"], []],
    ],
    [
      "a hide on a line that closes and opens the layout",
      SLOT,
      [OPEN, "Two.", "[[close hud]] [[open hud]] [[hide box]] Three.", "Four."],
      none,
      [[], [], ["box", "emblem"], []],
    ],
    [
      "a hide on a line that closes and opens the layout, with a computed `#clear`",
      LIVE_SLOT,
      [OPEN, "Two.", "[[close hud]] [[open hud]] [[hide box]] Three.", "Four."],
      none,
      [[], [], ["box", "emblem"], []],
    ],
    [
      "a hide on a line that opens, closes and opens the layout",
      LIVE_SLOT,
      ["One.", "[[open hud]] [[close hud]] [[open hud]] [[hide box]] Two.", "Three."],
      none,
      [[], ["box", "emblem"], []],
    ],
    [
      "a `show` without a picture on a line that closes and opens the layout, with a computed `#clear`",
      LIVE_SLOT,
      [OPEN, "Two.", "[[close hud]] [[open hud]] [[show box]] Three.", "Four."],
      none,
      [[], [], [], []],
    ],
    [
      "a `show` without a picture on the line that opens the layout, with a computed `#clear`",
      LIVE_SLOT,
      ["One.", "[[open hud]] [[show box]] Two.", "Three."],
      none,
      [[], ["box", "emblem"], []],
    ],
    ["a picture that a `#clear` of another place does not reach", limited(""), [OPEN, "KIM: Two.", "Three."], day, [["emblem", "left", "right"], ["emblem", "left", "right"], ["emblem", "left", "right"]]],
    [
      "a picture in an element for one speaker that a `#clear` reaches",
      hud("left { emblem #speaker=KIM #clear { image } }", "right { emblem #clear { image } }"),
      [OPEN, "[[show emblem NIGHT]] KIM: Two.", "KIM: Three.", "Four."],
      none,
      [[], ["emblem", "left", "right"], [], []],
    ],
  ])("%s", async (_, declared, lines, styled, names) => {
    expect(await read(declared, lines, styled)).toEqual({ play: names, search: names });
  });
});

describe("a clear and a style's picture in an element for one speaker (I-5172)", () => {
  const shownAt = async (declared: string, lines: string[]): Promise<string[][]> => {
    const h = await start(story(declared, [...lines, "Last."]));
    const told = new Map<string, string>();
    const seen: string[][] = [];
    for (let beat = 0; beat < lines.length; beat += 1) {
      if (beat > 0) {
        await next(h);
      }
      await reportPictures(h, day, told);
      seen.push(shownIn(h));
    }
    return seen;
  };

  test("a clear that does not reach it leaves it", async () => {
    expect(await shownAt(limited(""), [OPEN, "KIM: Two.", "Three."])).toEqual([["DAY", "DAY"], ["DAY", "DAY"], ["DAY", "DAY"]]);
  });

  test("a clear that reaches it takes back the picture of a line", async () => {
    expect(await shownAt(limited(" #clear"), [OPEN, "[[show emblem NIGHT]] KIM: Two.", "KIM: Three."])).toEqual([
      ["DAY", "DAY"],
      ["NIGHT", "NIGHT"],
      ["DAY", "DAY"],
    ]);
  });
});

describe("the record of what shows an element with `#clear` (I-5172)", () => {
  const savedOnSecondLine = async (source: string): Promise<string> => {
    const h = await start(source);
    await next(h);
    return h.game.save();
  };

  const recordOf = (save: string): unknown => JSON.parse(save).modules.ui.clearShown;

  test("is saved where a style tests what is showing", async () => {
    expect(Object.values(recordOf(await savedOnSecondLine(story(BOX, ["One.", "[[open hud]] Two.", "Three."]))) ?? {})).toEqual(["open"]);
  });

  test("is not saved where no style sets a picture", async () => {
    const source = `define image.NIGHT {\n  src = "https://example.com/night.png"\n}\n${BOX}scene start\n  One.\n  [[open hud]] Two.\n  Three.\nend\n`;
    expect(recordOf(await savedOnSecondLine(source))).toBeUndefined();
  });

  const afterHideAndClear = async (declared: string): Promise<Harness> => {
    const h = await start(story(declared, [OPEN, "[[hide box]] Two.", "Three.", "Four."]));
    await next(h);
    await next(h);
    expect(ui(h).state.clearShown).toBeUndefined();
    return h;
  };

  test("does not take back an earlier line's hide when the display mode changes", async () => {
    const h = await afterHideAndClear(`override config.ui {\n  layouts_initial = { "textbox" }\n}\n${SLOT}`);
    h.game.context.system.previewing = true;
    h.game.setStartingDisplayMode("textstream");
    await flushMicrotasks(20);
    expect(ui(h).state.clearShown).toBeUndefined();
  });

  test.each<[string, number, string[]]>([
    ["a line before the last clear", 2, ["open"]],
    ["the line that was showing", 1, ["open"]],
  ])("does not carry into a loaded save the hide of %s", async (_, beats, recorded) => {
    const h = await start(story(SLOT, [OPEN, "[[hide box]] Two.", "Three.", "Four."]));
    for (let beat = 0; beat < beats; beat += 1) {
      await next(h);
    }
    const saved = JSON.parse(h.game.save());
    saved.modules.ui.layout = [{ name: "hud", auto: true }];
    delete saved.modules.ui.clearShown;
    h.game.load(JSON.stringify(saved));
    await flushMicrotasks(20);
    expect(Object.values(ui(h).state.clearShown ?? {})).toEqual(recorded);
  });

  test("comes back with a step back to the choice after a layout opened", async () => {
    const source = story(BOX, ["One.", "[[open hud]] Two.", "choose", "  + [Go]", "    [[show box DUSK]] Three.", "    Four.", "end"]);
    const h = await start(source);
    await next(h);
    await next(h);
    const before = structuredClone(ui(h).state.clearShown);
    expect(Object.values(before ?? {})).toEqual(["open"]);
    h.game.chosePathToContinue(0);
    await flushMicrotasks(20);
    await typed(h);
    expect(ui(h).state.image?.box).toBeDefined();
    expect((await h.game.rollBack("beat")).moved).toBe(true);
    await flushMicrotasks(20);
    expect(ui(h).state.clearShown).toEqual(before);
    expect(recordOf(h.game.save())).toEqual(before);
  });

  test("may be missing from a save", async () => {
    const source = story(BOX, ["One.", "[[open hud]] Two.", "Three."]);
    const saved = JSON.parse(await savedOnSecondLine(source));
    delete saved.modules.ui.clearShown;
    const h = createHarness(source, 0, { reactive: true, autoOpenAll: false, beforeConnect: (game) => game.load(JSON.stringify(saved)) });
    await h.ready;
    expect(h.errors).toEqual([]);
    expect(ui(h).findIds("box")).toHaveLength(1);
    expect(ui(h).state.clearShown).toBeUndefined();
  });
});
