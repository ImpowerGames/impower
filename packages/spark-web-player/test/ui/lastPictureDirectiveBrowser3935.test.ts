// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Frame, Look } from "./harness/pictureOpacityPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const FADES = `override style.stage {
  (>> portrait) {
    opacity = 1
    transition = "opacity 0.6s linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}`;

const LATE_WORDS = `override style.main {
  (>> told) {
    opacity = 1
    height = "20px"
    transition = "height 0.3s linear"
    (@initial) { height = "0px" }
  }
}`;

const LAYER = "portrait { image }";

const CAST = "cast { template.actor { portrait { image } } }";

const story = (styles: string, lines: string[], portrait = LAYER) => `override config.ui {
  layouts_initial = { }
}

define image.mia {
  src = "https://example.com/mia.png"
}

define image.leo {
  src = "https://example.com/leo.png"
}

define animation.dim {
  keyframes { { opacity = "0.5" } }
  timing { duration = 0 }
}

define animation.slide {
  keyframes { { transform = "translateX(20px)" } }
  timing { duration = 0 }
}

define animation.dimslide {
  keyframes { { opacity = "0.3", transform = "translateX(20px)" } }
  timing { duration = 0 }
}

define framing.near {
  x = "50%"
  y = "50%"
  zoom = 2
}

define animation.blink {
  keyframes { { opacity = "0.2" }, { opacity = "0.6" } }
  timing { duration = 0.3, iterations = "infinite" }
}

replace layout stage {
  ${portrait}
}
replace layout main {
  content #kind=dialogue #clear { text }
  content.told #kind=action #clear { text }
  speakername #clear { text }
}

${styles}

scene start
${lines.map((line) => `  ${line}`).join("\n")}
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "last-picture-directive-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/pictureOpacityPage.ts")],
    bundle: true,
    define: VM_IN_PAGE,
    format: "iife",
    outfile: join(outDir, "page.js"),
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    logLevel: "silent",
  });
  writeFileSync(
    join(outDir, "page.html"),
    `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`,
  );
  css = readFileSync(resolve(__dirname, "../../src/spark-web-player.css"), "utf8");
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  rmSync(outDir, { recursive: true, force: true });
}, 60_000);

const call = <T>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(({ name, args }) => (window as any).pictureProbe[name](...args), { name, args }) as Promise<T>;

async function open<T>(source: string, play: boolean, run: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "pictureProbe" in window);
    await call(page, "boot", source, css, play);
    return await run(page);
  } finally {
    await context.close();
  }
}

const played = (source: string, clicks: number, ms: number): Promise<Frame[]> =>
  open(source, true, async (page) => {
    let frames: Frame[] = [];
    for (let i = 0; i < clicks; i += 1) {
      frames = await call<Frame[]>(page, "advance", ".portrait", i === clicks - 1 ? ms : 900);
    }
    return frames;
  });

async function previewAfter(page: Page, source: string, earlier: string[]): Promise<Look[]> {
  const at = (text: string) => source.split("\n").findIndex((each) => each.includes(text));
  for (const line of earlier) {
    const looks = await call<Look[]>(page, "preview", at(line), ".portrait");
    if (line === SHOWING) {
      expect(looks[0]?.pictures, `the preview of ${line}`).toEqual(["mia"]);
    }
  }
  return call<Look[]>(page, "preview", at("Quietly."), ".portrait");
}

const drawnOf = (looks: Look[]) => Math.max(0, ...looks.map(({ drawn }) => drawn));

const tell = (frames: Frame[]) =>
  frames
    .map(({ at, looks }) => `${Math.round(at)} ms ${looks.map((l) => `[${l.pictures}] drawn=${l.drawn} ${l.transform}`).join(" | ")}`)
    .join("\n");

const expectRises = (values: number[], told: string) => {
  for (let i = 1; i < values.length; i += 1) {
    expect(values[i], told).toBeGreaterThanOrEqual(values[i - 1]! - 0.001);
  }
};

const SHOWING = "MIA: [[show portrait mia]] Follow me.";
const HIDDEN = "[[hide portrait]] They slip out.";
const MOVED = "matrix(1, 0, 0, 1, 20, 0)";
const TWO_SHOWS =
  "[[animate portrait with dim]] [[show portrait mia after 0.2s]] [[hide portrait after 0.5s]] [[show portrait leo after 0.9s]] Quietly.";

type Turn = [from: number, to: number, drawn: number[] | "rises" | "falls"];

const LINES: [name: string, styles: string, before: string[], line: string, turns: Turn[], end: number][] = [
  ["a hide", "", [], "[[animate portrait with dim]] [[hide portrait]] Quietly.", [[0, 1200, [1, 0]], [150, 1200, [0]]], 0],
  ["a hide of a portrait that fades", FADES, [], "[[animate portrait with dim]] [[hide portrait]] Quietly.", [[0, 800, "falls"], [150, 500, "falls"], [900, 1200, [0]]], 0],
  ["a hide before words that start late", LATE_WORDS, [], "[[animate portrait with dim]] [[hide portrait]] Quietly.", [[0, 1200, [1, 0]], [150, 1200, [0]]], 0],
  ["a hide that lasts past the start of the words", LATE_WORDS, [], "[[animate portrait with dim]] [[hide portrait over 0.8s]] Quietly.", [[0, 1200, "falls"], [1000, 1200, [0]]], 0],
  ["a hide with `after`", "", [], "[[animate portrait with dim]] [[hide portrait after 0.5s]] Quietly.", [[150, 450, [0.5]], [620, 1200, [0]]], 0],
  ["a timed hide with `after`", "", [], "[[animate portrait with dim]] [[hide portrait after 0.4s over 0.4s]] Quietly.", [[150, 380, [0.5]], [150, 1200, "falls"], [1000, 1200, [0]]], 0],
  ["a hide that starts before the animation's own `after`", "", [], "[[animate portrait with dim after 0.6s]] [[hide portrait after 0.3s]] Quietly.", [[0, 250, [1]], [420, 1200, [0]]], 0],
  ["a hide, where the animation also moves the portrait", "", [], "[[animate portrait with dimslide]] [[hide portrait after 0.5s]] Quietly.", [[150, 450, [0.3]], [620, 1200, [0]]], 0],
  ["a show", "", [], "[[animate portrait with dim]] [[show portrait leo]] Quietly.", [[0, 1200, [1]]], 1],
  ["a show with `after`", "", [], "[[animate portrait with dim]] [[show portrait leo after 0.5s]] Quietly.", [[150, 450, [0.5]], [620, 1200, [1]]], 1],
  ["a show that starts before the words", LATE_WORDS, [], "[[animate portrait with dim]] [[show portrait leo after 0.1s]] Quietly.", [[0, 1200, [1]]], 1],
  ["a show, where the animation never ends", "", [], "[[animate portrait with blink]] [[show portrait leo after 0.5s]] Quietly.", [[620, 1200, [1]]], 1],
  ["two shows and a hide of a portrait that fades in", FADES, [HIDDEN], TWO_SHOWS, [[0, 190, [0]], [290, 480, "rises"], [600, 890, [0]], [980, 1450, "rises"], [1650, 1800, [1]]], 1],
  ["two shows and a hide, with words that start late", `${LATE_WORDS}\n\n${FADES}`, [SHOWING, HIDDEN, "MIA: Stay close."], TWO_SHOWS, [[0, 190, [0]], [290, 480, "rises"], [600, 890, [0]], [980, 1450, "rises"], [1650, 1800, [1]]], 1],
  ["a show that follows another show", "", [], "[[show portrait leo]] [[animate portrait with dim]] [[show portrait mia after 0.5s]] Quietly.", [[150, 450, [0.5]], [620, 1200, [1]]], 1],
  ["a hide of a portrait that an earlier line brought back", "", [HIDDEN, "[[show portrait]] Back again."], "[[animate portrait with dim]] [[hide portrait]] Quietly.", [[0, 1200, [1, 0]], [150, 1200, [0]]], 0],
];

describe("in Chromium, the directive written last for a portrait decides how a line leaves it (I-3935)", () => {
  test.each(LINES)("an animation written before %s", async (_, styles, before, line, turns) => {
    const frames = await played(story(styles, [SHOWING, ...before, line]), before.length + 1, 1900);
    const all = tell(frames);
    for (const [from, to, look] of turns) {
      const during = `from ${from} to ${to} ms: ${all}`;
      const drawn = frames.filter(({ at }) => at >= from && at <= to).map(({ looks }) => drawnOf(looks));
      expect(drawn.length, during).toBeGreaterThan(3);
      if (typeof look === "string") {
        expect(new Set(drawn).size, during).toBeGreaterThan(3);
        expectRises(look === "rises" ? drawn : drawn.reverse(), during);
      } else {
        expect(drawn.filter((each) => !look.some((value) => Math.abs(value - each) < 0.001)), during).toEqual([]);
      }
    }
  }, 120_000);

  test("an animation written after the hide holds the portrait at its own opacity", async () => {
    const frames = await played(story("", [SHOWING, "[[hide portrait]] [[animate portrait with dim]] Quietly."]), 1, 900);
    expect(drawnOf(frames.at(-1)!.looks), tell(frames)).toBe(0.5);
  }, 120_000);

  test("an animation that only moves the portrait keeps playing beside a hide written after it", async () => {
    const frames = await played(story("", [SHOWING, "[[animate portrait with slide]] [[hide portrait after 0.5s]] Quietly."]), 1, 1000);
    const told = tell(frames);
    const waiting = frames.filter(({ at }) => at >= 150 && at <= 450).flatMap(({ looks }) => looks);
    expect(waiting.length, told).toBeGreaterThan(3);
    expect(new Set(waiting.map(({ drawn, transform }) => `${drawn} ${transform}`)), told).toEqual(new Set([`1 ${MOVED}`]));
    expect(frames.at(-1)!.looks[0], told).toMatchObject({ drawn: 0, transform: MOVED });
  }, 120_000);
});

describe("in Chromium, a loaded save keeps the order the lines wrote (I-3935)", () => {
  const PICTURED = `override style.stage {
  (>> portrait) {
    background_image = image.leo
  }
}`;
  const CASES: [name: string, styles: string, portrait: string, lines: string[], end: number][] = [
    ["a hide after an earlier line's animation", "", LAYER, ["[[animate portrait with dim]] They wait.", "[[hide portrait]] Quietly."], 0],
    ["a hide after a show and an earlier line's animation", "", LAYER, [HIDDEN, "[[show portrait]] Back again.", "[[animate portrait with dim]] They wait.", "[[hide portrait]] Quietly."], 0],
    ["an animation after an earlier line's hide", "", LAYER, [HIDDEN, "[[animate portrait with dim]] Quietly."], 0.5],
    ["an animation after a hide on one line", "", LAYER, ["[[hide portrait]] [[animate portrait with dim]] Quietly."], 0.5],
    ["a show without a picture after an animation", "", LAYER, [HIDDEN, "[[animate portrait with dim]] They wait.", "[[show portrait]] Quietly."], 1],
    ["a hide of a cast's portrait after an animation", "", CAST, ["MIA: [[hide portrait]] Gone.", "MIA: [[show portrait]] Back.", "MIA: [[animate portrait with dim]] [[hide portrait]] Quietly."], 0],
    ["a hide of a portrait whose style names a picture", PICTURED, LAYER, [HIDDEN, "[[show portrait]] Back again.", "[[animate portrait with dim]] [[hide portrait]] Quietly."], 0],
  ];

  test.each(CASES)("%s", async (_, styles, portrait, lines, end) => {
    const source = story(styles, [SHOWING, ...lines, "Nobody sees."], portrait);
    await open(source, true, async (page) => {
      let frames: Frame[] = [];
      for (let i = 0; i < lines.length; i += 1) {
        frames = await call<Frame[]>(page, "advance", ".portrait", 700);
      }
      expect(drawnOf(frames.at(-1)!.looks), `played: ${tell(frames)}`).toBeCloseTo(end, 5);
      await call(page, "advance", ".portrait", 400);
      const loaded = await call<Look[]>(page, "loadSave", source, css, ".portrait");
      expect(drawnOf(loaded), `loaded save: ${JSON.stringify(loaded)}`).toBeCloseTo(end, 5);
    });
  }, 120_000);
});

describe("in Chromium, a picture shown after a move keeps its own place (I-3935)", () => {
  const zooms = (page: Page) =>
    page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>("#game-ui .portrait .image > .instance")).map((el) => getComputedStyle(el).scale));

  test.each(["[[show portrait leo]]", "[[show portrait leo after 0.4s]]"])("`[[animate portrait to near]] %s`", async (show) => {
    const source = story("", [SHOWING, `[[animate portrait to near]] ${show} Quietly.`]);
    await open(source, true, async (page) => {
      const frames = await call<Frame[]>(page, "advance", ".portrait", 900);
      expect(frames.at(-1)!.looks[0]!.pictures, tell(frames)).toEqual(["leo"]);
      expect(await zooms(page)).toEqual(["none"]);
      await call(page, "loadSave", source, css, ".portrait");
      expect(await zooms(page)).toEqual(["none"]);
    });
  }, 120_000);

  test("a move written after the show still moves the new picture", async () => {
    await open(story("", [SHOWING, "[[show portrait leo]] [[animate portrait to near]] Quietly."]), true, async (page) => {
      await call<Frame[]>(page, "advance", ".portrait", 900);
      expect(await zooms(page)).toEqual(["2"]);
    });
  }, 120_000);
});

describe("in Chromium, a line's settled looks are the one it ends on when played (I-3935)", () => {
  test.each(LINES)("an animation written before %s", async (_, styles, before, line, __, end) => {
    const source = story(styles, [SHOWING, ...before, line, "Nobody sees."]);
    const lineOf = (text: string) => source.split("\n").findIndex((each) => each.includes(text));
    const expectEnd = (looks: Look[], how: string) => expect(drawnOf(looks), `${how}: ${JSON.stringify(looks)}`).toBeCloseTo(end, 5);
    await open(source, false, async (page) => {
      expectEnd(await previewAfter(page, source, [SHOWING, ...before]), "preview");
      const replayed = await call<Frame[]>(page, "replayBeat", lineOf(SHOWING), lineOf("Quietly."), ".portrait", 2000);
      expectEnd(replayed.at(-1)!.looks, "Replay beat");
      expectEnd(await call<Look[]>(page, "preview", lineOf("Nobody sees."), ".portrait"), "the preview of the next line");
    });
    await open(source, true, async (page) => {
      for (let i = 0; i < before.length; i += 1) {
        await call(page, "advance", ".portrait", 900);
      }
      const cut = await call<Frame[]>(page, "cut", ".portrait", 250, 400);
      expectEnd(cut.at(-1)!.looks, "a click during the line");
      await call(page, "advance", ".portrait", 900);
      expectEnd(await call<Look[]>(page, "stepBack", ".portrait"), "step back");
      await call(page, "advance", ".portrait", 900);
      expectEnd(await call<Look[]>(page, "loadSave", source, css, ".portrait"), "loaded save");
    });
  }, 180_000);
});

describe("in Chromium, a cast's portrait keeps the order across a character and a layer (I-3935)", () => {
  const CHARACTER = `define character.mia {
  name = "Mia"
}`;

  test.each([
    "[[animate mia with dim]] [[show portrait mia after 0.4s]]",
    "[[animate mia with dim]] [[show mia after 0.4s]]",
    "[[animate portrait with dim]] [[show mia after 0.4s]]",
  ])("`%s`", async (directives) => {
    const source = story(CHARACTER, [SHOWING, `${directives} Quietly.`, "Nobody sees."], CAST);
    const lineOf = (text: string) => source.split("\n").findIndex((each) => each.includes(text));
    await open(source, false, async (page) => {
      expect(drawnOf(await previewAfter(page, source, [SHOWING])), "preview").toBe(1);
      const replayed = await call<Frame[]>(page, "replayBeat", lineOf(SHOWING), lineOf("Quietly."), ".portrait", 1200);
      expect(drawnOf(replayed.at(-1)!.looks), `Replay beat: ${tell(replayed)}`).toBe(1);
    });
    await open(source, true, async (page) => {
      const frames = await call<Frame[]>(page, "advance", ".portrait", 1000);
      const drawn = (from: number, to: number) => new Set(frames.filter(({ at }) => at >= from && at <= to).map(({ looks }) => drawnOf(looks)));
      expect(drawn(150, 350), tell(frames)).toEqual(new Set([0.5]));
      expect(drawn(520, 1000), tell(frames)).toEqual(new Set([1]));
      await call(page, "advance", ".portrait", 400);
      expect(drawnOf(await call<Look[]>(page, "stepBack", ".portrait")), "step back").toBe(1);
      await call(page, "advance", ".portrait", 400);
      expect(drawnOf(await call<Look[]>(page, "loadSave", source, css, ".portrait")), "loaded save").toBe(1);
    });
  }, 120_000);
});
