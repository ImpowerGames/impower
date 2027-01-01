import { describe, expect, test, vi } from "vitest";
import { connected, type Harness, next, scene, start, ui } from "./harness/showings";
import { flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

vi.setConfig({ testTimeout: 60_000 });

const PICTURES = ["DAY", "NIGHT"]
  .map((name) => `define image.${name} {\n  src = "https://example.com/${name.toLowerCase()}.png"\n}\n`)
  .join("");

const NAMES = ["emblem", "outer", "other"];

const reading = (layouts: string, ...lines: string[]) => `${PICTURES}${layouts}
override style.stage {
${NAMES.map((name) => `  (@showing(${name})) { image = "NIGHT" }\n`).join("")}}
${scene(...(lines as [string, ...string[]]))}`;

const story = (hud: string, ...lines: string[]) => reading(`layout hud {\n  ${hud}\n}`, "[[open hud]] One.", ...lines);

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

const readBeats = async (source: string, beats: number) => {
  const h = await start(source);
  const seen: string[][] = [];
  for (let beat = 0; beat < beats; beat += 1) {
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

const read = (hud: string, ...lines: string[]) => readBeats(story(hud, ...lines), lines.length + 1);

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

  test.each([
    ["[[open a]] [[open b]]", "outer", "other"],
    ["[[open b]] [[open a]]", "other", "outer"],
  ])("after %s an indexed hide reaches the same element in play and in the search", async (opens, first, second) => {
    const layouts = `layout a {\n  outer { ${DAY} }\n}\nlayout b {\n  other { emblem { image "NIGHT" } }\n}`;
    expect(await readBeats(reading(layouts, `${opens} One.`, "[[hide emblem#0]] Two.", "[[show emblem#0]] [[hide emblem#1]] Three."), 3)).toEqual([
      ["emblem", "outer", "other"],
      ["emblem", second],
      ["emblem", first],
    ]);
  });

  test("a layout opened after the hide shows and counts its own picture", async () => {
    const source = reading(
      `layout a {\n  outer { ${DAY} }\n}\nlayout b {\n  other { emblem { image "NIGHT" } }\n}`,
      "[[open a]] One.",
      "[[hide emblem]] Two.",
      "[[open b]] Three.",
      "[[close a]] Four.",
      "[[open a]] Five.",
      "[[hide emblem]] Six.",
      "[[close b]] Seven.",
      "[[open b]] Eight.",
    );
    expect(await readBeats(source, 8)).toEqual([
      ["emblem", "outer"],
      [],
      ["emblem", "other"],
      ["emblem", "other"],
      ["emblem", "outer", "other"],
      [],
      [],
      ["emblem", "other"],
    ]);
  });

  test("one layout in the slots of two others is read where it is drawn", async () => {
    const source = reading(
      `layout a {\n  slot { inner }\n}\nlayout b {\n  slot { inner }\n}\nlayout inner {\n  ${DAY}\n}`,
      "[[open a to inner]] One.",
      "[[hide emblem]] Two.",
      "[[open b to inner]] Three.",
      "[[close b]] Four.",
      "[[open b to inner]] Five.",
      "[[show emblem]] Six.",
      "[[hide emblem#0]] Seven.",
      "[[hide emblem#1]] Eight.",
    );
    expect(await readBeats(source, 8)).toEqual([["emblem"], [], ["emblem"], [], ["emblem"], ["emblem"], ["emblem"], []]);
  });

  test("an indexed hide counts the elements in the order they are drawn", async () => {
    const source = reading(
      `layout a {\n  slot { inner }\n  outer { ${DAY} }\n}\nlayout inner {\n  other { emblem { image "NIGHT" } }\n}`,
      "[[open a to inner]] One.",
      "[[hide emblem#0]] Two.",
      "[[show emblem#0]] [[hide emblem#1]] Three.",
    );
    expect(await readBeats(source, 3)).toEqual([["emblem", "outer", "other"], ["emblem", "outer"], ["emblem", "other"]]);
  });

  test("an indexed hide passes over an element whose condition is false", async () => {
    const hud = `if off then\n    outer { emblem { image "NIGHT" } }\n  end\n  other { ${DAY} }`;
    const source = `store off = false\n${story(hud, "[[hide emblem#0]] Two.")}`;
    expect(await readBeats(source, 2)).toEqual([["emblem", "other"], []]);
  });

  test("a component's picture in a layout opened after the hide counts", async () => {
    const source = reading(
      `component medal() {\n  emblem { image "DAY" }\n}\nlayout a {\n  outer { medal }\n}\nlayout b {\n  other { medal }\n}`,
      "[[open a]] One.",
      "[[hide emblem]] Two.",
      "[[open b]] Three.",
    );
    expect(await readBeats(source, 3)).toEqual([["emblem", "outer"], [], ["emblem", "other"]]);
  });

  test("a hide in a layout opened after another hide is an exit", async () => {
    const h = await start(
      reading(
        `layout a {\n  outer { ${DAY} }\n}\nlayout b {\n  other { emblem { image "NIGHT" } }\n}`,
        "[[open a]] One.",
        "[[hide emblem]] Two.",
        "[[open b]] Three.",
        "[[hide emblem with fadeout over 0.5s]] Four.",
      ),
      { holdExits: true } as never,
    );
    await next(h);
    await next(h);
    await next(h);
    expect(h.heldExits().length).toBe(1);
    expect(namesShown(h)).toContain("other");
    h.releaseExits();
    await flushMicrotasks(20);
    expect(namesShown(h)).toEqual([]);
  });

  test("a hide of a picture inside an element that is not showing is no exit", async () => {
    const h = await start(story(`outer #clear {\n    image\n    ${DAY}\n  }`, "[[hide emblem with fadeout over 0.5s]] Two."), { holdExits: true } as never);
    expect(namesShown(h)).toEqual([]);
    await next(h);
    expect(h.heldExits().length).toBe(0);
  });

  test("an animation leaves the newest show or hide deciding", async () => {
    expect(
      await read(
        DAY,
        "[[hide emblem]] Two.",
        "[[show emblem#0]] Three.",
        "[[animate emblem with bounce]] Four.",
        "[[show emblem]] Five.",
        "[[hide emblem#0]] Six.",
        "[[animate emblem with bounce]] Seven.",
      ),
    ).toEqual([["emblem"], [], ["emblem"], ["emblem"], ["emblem"], [], []]);
  });

  test.each(["[[animate emblem with bounce over 0.5s]]", "[[show emblem with fadein over 0.5s]]"])("%s is no exit", async (line) => {
    const h = await start(story(DAY, `${line} Two.`), { holdExits: true } as never);
    await next(h);
    expect(h.heldExits().length).toBe(0);
    expect(namesShown(h)).toEqual(["emblem"]);
  });

  test("a show that interrupts the fade is no exit of its own", async () => {
    const h = await start(
      story(DAY, "[[hide emblem with fadeout over 0.5s]] Two.", "[[show emblem with fadein over 0.5s]] Three."),
      { holdExits: true } as never,
    );
    await next(h);
    expect(h.heldExits().length).toBe(1);
    await next(h);
    expect(h.heldExits().length).toBe(1);
    h.releaseExits();
    await flushMicrotasks(20);
    expect(namesShown(h)).toEqual(["emblem"]);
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
