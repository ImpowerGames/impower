import { describe, expect, test, vi } from "vitest";
import { connected, type Harness, next, scene, start, ui } from "./harness/showings";
import { flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

vi.setConfig({ testTimeout: 60_000 });

const PICTURES = ["DAY", "NIGHT"]
  .map((name) => `define image.${name} {\n  src = "https://example.com/${name.toLowerCase()}.png"\n}\n`)
  .join("");

const NAMES = ["emblem", "outer"];

const story = (hud: string, ...lines: string[]) => `${PICTURES}layout hud {
  ${hud}
}
override style.stage {
${NAMES.map((name) => `  (@showing(${name})) { image = "NIGHT" }\n`).join("")}}
${scene("[[open hud]] One.", ...lines)}`;

const namesShown = (h: Harness): string[] => {
  const truth: Record<string, boolean> = ui(h).styleImages.styleConditionTruth();
  return NAMES.filter((name) => truth[`showing:${name}`]);
};

const inSearch = (h: Harness): string[] => {
  h.game.context.system.simulating = "start";
  const names = namesShown(h);
  h.game.context.system.simulating = undefined;
  return names;
};

const told = (h: Harness): number =>
  wire(h.messages)
    .filter(({ method }: any) => method === "ui/showing")
    .reduce((count: number, { params }: any) => (params.reset ? 0 : count) + (params.changes.emblem ?? 0), 0);

const read = async (hud: string, ...lines: string[]) => {
  const h = await start(story(hud, ...lines));
  const seen: string[][] = [];
  for (let beat = 0; beat <= lines.length; beat += 1) {
    if (beat > 0) {
      await next(h);
    }
    const names = namesShown(h);
    expect(inSearch(h)).toEqual(names);
    expect(told(h) > 0).toBe(names.includes("emblem"));
    seen.push(names);
  }
  return seen;
};

const DAY = `emblem { image "DAY" }`;

describe("`@showing` stops counting a picture the layout wrote once a line has hidden it (I-5071)", () => {
  test.each<[string, string, string]>([
    ["a hide in one frame", DAY, "[[hide emblem]]"],
    ["a hide with a fade", DAY, "[[hide emblem with fadeout over 0.5s]]"],
    ["a hide of a mask", `emblem { mask "DAY" }`, "[[hide emblem]]"],
    ["a hide of the element by its number", DAY, "[[hide emblem#0]]"],
    ["a hide of a picture a line showed", "emblem { image }", "[[show emblem DAY]] And.\n  [[hide emblem]]"],
  ])("%s", async (_, hud, hide) => {
    const seen = await read(hud, `${hide} Two.`, "Three.", "Four.");
    expect(seen.at(-1)).toEqual([]);
  });

  test("another picture in the element around it goes on counting", async () => {
    expect(await read(`outer {\n    image "NIGHT"\n    ${DAY}\n  }`, "[[hide emblem]] Two.", "[[hide outer]] Three.")).toEqual([
      ["emblem", "outer"],
      ["outer"],
      [],
    ]);
  });

  test("a later show counts again, whichever way the line names the element", async () => {
    expect(
      await read(
        DAY,
        "[[hide emblem]] Two.",
        "[[show emblem]] Three.",
        "[[hide emblem#0]] Four.",
        "[[show emblem]] Five.",
        "[[hide emblem]] Six.",
        "[[show emblem NIGHT]] Seven.",
        "[[hide emblem]] Eight.",
      ),
    ).toEqual([["emblem"], [], ["emblem"], [], ["emblem"], [], ["emblem"], []]);
  });

  test("a layout opened again counts its picture again", async () => {
    expect(await read(DAY, "[[hide emblem]] Two.", "[[close hud]] Three.", "[[open hud]] Four.")).toEqual([["emblem"], [], [], ["emblem"]]);
  });

  test("a picture hidden before a save stays uncounted once the save is loaded, and the newest write to it decides", async () => {
    for (const [lines, shown] of [
      [["[[hide emblem]] Two."], []],
      [["[[hide emblem]] Two.", "[[show emblem#0]] Three.", "[[hide emblem]] Four."], []],
      [["[[hide emblem#0]] Two.", "[[show emblem]] Three."], ["emblem"]],
    ] as const) {
      const source = story(DAY, ...lines);
      const h = await start(source);
      for (const _ of lines) {
        await next(h);
      }
      const loaded = await connected(source, { loadCheckpoint: h.game.save() });
      await flushMicrotasks(20);
      expect(namesShown(loaded)).toEqual(shown);
      expect(inSearch(loaded)).toEqual(shown);
    }
  });

  test("two elements of one name are hidden one by one", async () => {
    expect(
      await read(`${DAY}\n  outer { emblem { image "NIGHT" } }`, "[[hide emblem#1]] Two.", "[[hide emblem#0]] Three.", "[[show emblem#1]] Four."),
    ).toEqual([["emblem", "outer"], ["emblem"], [], ["emblem", "outer"]]);
  });

  test("the picture counts until its fade has ended", async () => {
    const h = await start(story(DAY, "[[hide emblem with fadeout over 0.5s]] Two."), { holdExits: true } as never);
    await next(h);
    expect(h.heldExits().length).toBe(1);
    expect(namesShown(h)).toEqual(["emblem"]);
    h.releaseExits();
    await flushMicrotasks(20);
    expect(namesShown(h)).toEqual([]);
    expect(told(h)).toBe(0);
  });
});
