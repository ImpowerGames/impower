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

const FADES = `override style.main {
  (>> portrait) {
    opacity = 1
    transition = "opacity 0.6s linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}`;

const FADES_IN = `override style.main {
  (>> portrait) {
    opacity = 1
    transition = "opacity 0.6s linear"
    (@initial) { opacity = 0 }
  }
}`;

const POPS = `override style.main {
  (>> portrait) {
    (@initial) { animation = "pop" }
  }
}`;

const SHOW_POPS = `override style.main {
  (>> portrait) {
    opacity = 1
    (@initial) { opacity = 0 }
    (@show) { animation = "pop" }
  }
}`;

const STEPS_IN = `override style.main {
  (>> portrait) {
    opacity = 1
    (@initial) { opacity = 0 }
  }
}`;

const FAINT = `override style.main {
  (>> portrait) {
    opacity = 0.6
  }
}`;

const CAST = "cast { template.actor { portrait #clear { image } } }";

const LAYER = "portrait { image }";

const CLEARED = "portrait #clear { image }";

const ANIMATIONS = `define animation.squash {
  keyframes { { transform = "scale(0.5)" } }
  timing { duration = 0 }
}

override animation.fadein {
  keyframes { { opacity = "0" }, { opacity = "1" } }
  timing { duration = 0.05 }
}

define animation.dim {
  keyframes { { opacity = "0.5" } }
  timing { duration = 0 }
}

define transition.broken {
  on_show = "unwritten"
}

define animation.vanish {
  keyframes { { opacity = "0" } }
  timing { duration = 0 }
}

define animation.dimslide {
  keyframes { { opacity = "0.3", transform = "translateX(20px)" } }
  timing { duration = 0 }
}

define animation.glow {
  keyframes { { opacity = "0.2", composite = "add" } }
  timing { duration = 0 }
}

define animation.blink {
  keyframes { { opacity = "0.2" }, { opacity = "1" } }
  timing { duration = 0.3, iterations = "infinite" }
}

define animation.pop {
  keyframes { { opacity = "0" }, { opacity = "1" } }
  timing { duration = 0.8, easing = "linear" }
}`;

const story = (layout: string, styles: string, lines: string[]) => `override config.ui {
  layouts_initial = { }
}

define image.raffles {
  src = "https://example.com/raffles.png"
}

define image.bunny {
  src = "https://example.com/bunny.png"
}

${ANIMATIONS}

replace layout stage {
}
replace layout main {
  ${layout}
  content.said #kind=dialogue #clear { text }
  content #kind=action #clear { text }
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
  outDir = mkdtempSync(join(tmpdir(), "picture-opacity-"));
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
  const asked: string[] = [];
  try {
    await context.route(/^https?:/, (route) => {
      asked.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "pictureProbe" in window);
    await call(page, "boot", source, css, play);
    return await run(page);
  } finally {
    await context.close();
    expect(asked, "addresses the page asked the network for").toEqual([]);
  }
}

async function played(source: string, clicks: number, ms: number, selector = ".portrait"): Promise<Frame[][]> {
  return open(source, true, async (page) => {
    const lines: Frame[][] = [];
    for (let i = 0; i < clicks; i += 1) {
      lines.push(await call<Frame[]>(page, "advance", selector, ms));
    }
    return lines;
  });
}

const tell = (frames: Frame[]) =>
  frames
    .map(
      ({ at, looks }) =>
        `${Math.round(at)} ms ${looks.map((l) => `${l.speaker ?? ""}[${l.pictures}] ${l.opacity} drawn=${l.drawn} before=${l.before} ${l.transform} ${l.translate}`).join(" | ")}`,
    )
    .join("\n");

const showing = (frames: Frame[], picture: string): Look[] =>
  frames.flatMap(({ looks }) => looks.filter(({ pictures }) => pictures.includes(picture)));

const partly = (looks: Look[]) => looks.filter(({ drawn }) => drawn > 0.02 && drawn < 0.98);

const expectRises = (values: number[], told: string) => {
  for (let i = 1; i < values.length; i += 1) {
    expect(values[i], told).toBeGreaterThanOrEqual(values[i - 1]! - 0.001);
  }
};

describe("in Chromium, an element that shows pictures takes its opacity from its own styles (I-2871)", () => {
  test("a new speaker's portrait, and one who returns after narration, fade in, and each fades out as it leaves", async () => {
    const source = story(CAST, FADES, [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "BUNNY: [[show portrait bunny]] Where to?",
      "They slip out of the window.",
      "BUNNY: [[show portrait bunny]] Wait.",
    ]);
    const [arrives, narration, returns] = await played(source, 3, 1600);
    for (const [frames, picture] of [[arrives, "bunny"], [returns, "bunny"]] as const) {
      const looks = showing(frames!, picture);
      expect(partly(looks).length, tell(frames!)).toBeGreaterThan(2);
      expectRises(looks.map(({ drawn }) => drawn), tell(frames!));
      expect(looks.at(-1)!.drawn, tell(frames!)).toBe(1);
    }
    for (const [frames, picture] of [[arrives, "raffles"], [narration, "bunny"]] as const) {
      const looks = showing(frames!, picture);
      expect(partly(looks).length, tell(frames!)).toBeGreaterThan(2);
      expectRises(looks.map(({ drawn }) => 1 - drawn), tell(frames!));
      expect(showing(frames!.slice(-1), picture), tell(frames!)).toEqual([]);
    }
  }, 120_000);

  test("a returning portrait keeps the author's finished transform while it fades in", async () => {
    const source = story(CAST, FADES, [
      "RAFFLES: [[show portrait raffles]] [[animate portrait with squash]] Follow me.",
      "They slip out.",
      "RAFFLES: [[show portrait raffles]] Now.",
    ]);
    const [, returns] = await played(source, 2, 1300);
    const looks = showing(returns!, "raffles");
    expect(partly(looks).length, tell(returns!)).toBeGreaterThan(2);
    expect(new Set(looks.map(({ transform }) => transform)), tell(returns!)).toEqual(new Set(["matrix(0.5, 0, 0, 0.5, 0, 0)"]));
    expect(looks.at(-1)!.drawn, tell(returns!)).toBe(1);
  }, 120_000);

  test("a finished timed fade-in stays in, and the portrait still fades in when it returns", async () => {
    const source = story(CAST, FADES, [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "RAFFLES: [[show portrait raffles]] [[animate portrait with fadein]] Come on.",
      "They slip out.",
      "RAFFLES: [[show portrait raffles]] Now.",
    ]);
    const [fadedIn, , returns] = await played(source, 3, 1300);
    expect(fadedIn!.at(-1)!.looks[0], tell(fadedIn!)).toMatchObject({ drawn: 1, pictures: ["raffles"] });
    const looks = showing(returns!, "raffles");
    expect(partly(looks).length, tell(returns!)).toBeGreaterThan(2);
    expect(looks.at(-1)!.drawn, tell(returns!)).toBe(1);
  }, 120_000);

  test("a dimmed text box stays dimmed when it arrives again", async () => {
    const styles = `override style.main {
  (>> said) {
    opacity = 1
    transition = "opacity 0.3s linear"
    (@initial) { opacity = 0 }
  }
}`;
    const source = story(LAYER, styles, [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "RAFFLES: [[animate dialogue with dim]] Come on.",
      "They slip out.",
      "RAFFLES: [[show portrait bunny]] Now.",
    ]);
    const [dimmed, narration, returns] = await played(source, 3, 700, ".content[data-kind=dialogue]");
    expect(dimmed!.at(-1)!.looks[0]!.opacity, tell(dimmed!)).toBe(0.5);
    for (const frames of [narration!, returns!]) {
      expect(new Set(frames.flatMap(({ looks }) => looks.map(({ opacity }) => opacity))), tell(frames)).toEqual(new Set([0.5]));
    }
  }, 120_000);

  test("a fade on the portrait's `@before` plays once as the portrait returns", async () => {
    const styles = `override style.main {
  (>> portrait) {
    (@before) {
      content = "''"
      opacity = 1
      transition = "opacity 0.6s linear"
    }
    (@initial @before) { opacity = 0 }
  }
}`;
    const source = story(CAST, styles, [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "They slip out.",
      "RAFFLES: [[show portrait raffles]] Now.",
    ]);
    const [, returns] = await played(source, 2, 1300);
    const values = showing(returns!, "raffles").map(({ before }) => before);
    expect(values.filter((value) => value > 0.02 && value < 0.98).length, tell(returns!)).toBeGreaterThan(2);
    expectRises(values, tell(returns!));
    expect(values.at(-1), tell(returns!)).toBe(1);
  }, 120_000);

  test("a portrait moving from 0 to 100 px keeps moving while it shows new pictures", async () => {
    const styles = `override style.main {
  (>> portrait) {
    translate = "0px 0"
    transition = "translate 1s linear"
  }
  (@showing(action)) { (>> portrait) { translate = "100px 0" } }
}`;
    const source = story(LAYER, styles, [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "[[show portrait bunny]] They slip out. [[show portrait raffles]] Quietly.",
    ]);
    const [frames] = await played(source, 1, 1700);
    const moved = frames!.map(({ looks }) => Number.parseFloat(looks[0]!.translate));
    const replaced = frames!.findLastIndex(({ looks }) => looks[0]!.pictures.includes("bunny"));
    expect(replaced, tell(frames!)).toBeGreaterThan(0);
    expect(moved[replaced], tell(frames!)).toBeGreaterThan(5);
    expect(moved[replaced], tell(frames!)).toBeLessThan(95);
    expectRises(moved, tell(frames!));
    expect(moved.filter((x) => x > 1 && x < 99).length, tell(frames!)).toBeGreaterThan(4);
    expect(moved.at(-1), tell(frames!)).toBe(100);
  }, 120_000);

  test("keyframes with `composite: add` add to the style's opacity, and the next picture is back at it", async () => {
    const source = story(LAYER, FAINT, [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "[[animate portrait with glow]] They slip out.",
      "[[show portrait bunny]] Quietly.",
    ]);
    const [glows, next] = await played(source, 2, 400);
    expect(glows![0]!.looks[0]!.drawn, tell(glows!)).toBeCloseTo(0.6, 5);
    expect(glows!.at(-1)!.looks[0]!.drawn, tell(glows!)).toBeCloseTo(0.8, 5);
    expect(next!.at(-1)!.looks[0], tell(next!)).toMatchObject({ pictures: ["bunny"] });
    expect(next!.at(-1)!.looks[0]!.drawn, tell(next!)).toBeCloseTo(0.6, 5);
  }, 120_000);

  test("a show takes the opacity from an animation that also moves the portrait, and leaves the move", async () => {
    const source = story(LAYER, "", [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "[[animate portrait with dimslide]] They slip out.",
      "[[show portrait bunny]] Quietly.",
    ]);
    const [dims, next] = await played(source, 2, 400);
    const moved = "matrix(1, 0, 0, 1, 20, 0)";
    expect(dims!.at(-1)!.looks[0], tell(dims!)).toMatchObject({ drawn: 0.3, transform: moved });
    expect(next!.at(-1)!.looks[0], tell(next!)).toMatchObject({ drawn: 1, transform: moved, pictures: ["bunny"] });
  }, 120_000);

  test("`[[hide portrait]]` stays hidden through the next lines, and the next show brings the portrait back", async () => {
    const source = story(LAYER, "", [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "[[hide portrait]] They slip out.",
      "Nobody sees.",
      "[[show portrait bunny]] Quietly.",
    ]);
    const [hides, next, shows] = await played(source, 3, 400);
    expect(hides!.at(-1)!.looks[0]!.drawn, tell(hides!)).toBe(0);
    expect(new Set(next!.map(({ looks }) => looks[0]!.drawn)), tell(next!)).toEqual(new Set([0]));
    expect(shows!.at(-1)!.looks[0], tell(shows!)).toMatchObject({ drawn: 1, pictures: ["bunny"] });
  }, 120_000);

  test("a show written with `after` leaves the portrait hidden until its picture appears", async () => {
    const source = story(LAYER, "", [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "[[hide portrait]] They slip out.",
      "[[show portrait bunny after 0.4s]] Quietly.",
    ]);
    const [, frames] = await played(source, 2, 1000);
    expect(showing(frames!, "raffles").every(({ drawn }) => drawn === 0), tell(frames!)).toBe(true);
    expect(frames!.at(-1)!.looks[0], tell(frames!)).toMatchObject({ drawn: 1, pictures: ["bunny"] });
  }, 120_000);

  test.each(["[[show portrait]]", "[[show portrait over 0.1s]]"])(
    "`%s` brings a hidden portrait back and leaves its later `@hide` to fade it out",
    async (show) => {
      const source = story(LAYER, FADES, [
        "RAFFLES: [[show portrait raffles]] Follow me.",
        "[[hide portrait]] They slip out.",
        `${show} Quietly.`,
        "[[hide portrait]] Gone.",
      ]);
      const [, shows, hides] = await played(source, 3, 1300);
      expect(shows![0]!.looks[0]!.drawn, tell(shows!)).toBe(0);
      expect(partly(showing(shows!, "raffles")).length, tell(shows!)).toBeGreaterThan(0);
      expectRises(showing(shows!, "raffles").map(({ drawn }) => drawn), tell(shows!));
      expect(shows!.at(-1)!.looks[0]!.drawn, tell(shows!)).toBe(1);
      expect(partly(showing(hides!, "raffles")).length, tell(hides!)).toBeGreaterThan(2);
      expect(hides!.at(-1)!.looks[0]!.drawn, tell(hides!)).toBe(0);
    },
    120_000,
  );

  test.each([
    ["[[show portrait]]", 0],
    ["[[show portrait over 0.2s]]", 3],
    ["[[show portrait after 0.3s over 0.2s]]", 3],
    ["[[show portrait after 0.3s over 0.02s]]", 0],
  ])("`%s` brings a hidden portrait styled at 0.6 back to 0.6, with no jump", async (show, frames) => {
    const source = story(LAYER, FAINT, [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "[[hide portrait]] They slip out.",
      `${show} Quietly.`,
    ]);
    const [, shows] = await played(source, 2, 1000);
    const drawn = showing(shows!, "raffles").map((look) => look.drawn);
    expect(drawn[0], tell(shows!)).toBe(0);
    expect(drawn.filter((opacity) => opacity > 0 && opacity < 0.6).length, tell(shows!)).toBeGreaterThanOrEqual(frames);
    expectRises(drawn, tell(shows!));
    expect(drawn.at(-1), tell(shows!)).toBeCloseTo(0.6, 5);
  }, 120_000);

  test.each([
    "[[show portrait after 0.3s]] Quietly.",
    "[[show portrait bunny after 0.3s]] Quietly.",
    "They come back quietly. [[show portrait bunny]]",
  ])("a hidden portrait fades in by its style when its show starts later in the line: `%s`", async (line) => {
    const source = story(LAYER, FADES, [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "[[hide portrait]] They slip out.",
      line,
    ]);
    const [, shows] = await played(source, 2, 2000);
    const drawn = shows!.map(({ looks }) => looks[0]!.drawn);
    expect(drawn[0], tell(shows!)).toBe(0);
    expect(drawn.filter((opacity) => opacity > 0.02 && opacity < 0.98).length, tell(shows!)).toBeGreaterThan(5);
    expectRises(drawn, tell(shows!));
    expect(drawn.at(-1), tell(shows!)).toBe(1);
  }, 120_000);

  describe.each([
    ["hidden, with an animation in `@initial`", LAYER, POPS, "[[hide portrait]] They slip out."],
    ["emptied, with a transition", CLEARED, FADES_IN, "They slip out."],
  ])("a portrait that is %s (I-3854)", (_, layout, styles, gone) => {
    const lines = (line: string) => [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      gone,
      line,
      "They look around.",
    ];
    const later: [line: string, picture: string][] = [
      ["[[show portrait bunny after 0.4s]] Quietly.", "bunny"],
      ["They come back quietly. [[show portrait bunny]]", "bunny"],
    ];
    if (layout === LAYER) {
      later.push(["[[show portrait after 0.4s]] Quietly.", "raffles"]);
    }

    test.each(later)("shows nothing until `%s` starts, then arrives once", async (line, picture) => {
      const [, shows] = await played(story(layout, styles, lines(line)), 2, 2400);
      const told = tell(shows!);
      const first = shows!.findIndex(({ looks }) => looks.some(({ drawn }) => drawn > 0));
      const arriving = shows!.slice(first);
      const drawn = arriving.map(({ looks }) => looks[0]!.drawn);
      expect(arriving[0]!.at, told).toBeGreaterThan(400);
      expect(drawn[0], told).toBeLessThan(0.2);
      expect(partly(arriving.flatMap(({ looks }) => looks)).length, told).toBeGreaterThan(5);
      expectRises(drawn, told);
      const full = drawn.findIndex((opacity) => opacity > 0.98);
      expect(arriving[full]!.at - arriving[0]!.at, told).toBeGreaterThan(450);
      expect(arriving.every(({ looks }) => looks[0]!.pictures.includes(picture)), told).toBe(true);
      expect(shows!.at(-1)!.looks, told).toMatchObject([{ drawn: 1, pictures: [picture], presence: null }]);
    }, 120_000);

    test("arrives with the line when its show starts the line", async () => {
      const [, shows] = await played(story(layout, styles, lines("[[show portrait bunny]] Quietly.")), 2, 1300);
      const first = shows!.find(({ looks }) => looks.some(({ drawn }) => drawn > 0));
      expect(first!.at, tell(shows!)).toBeLessThan(250);
      expect(partly(showing(shows!, "bunny")).length, tell(shows!)).toBeGreaterThan(5);
      expectRises(shows!.map(({ looks }) => looks[0]!.drawn), tell(shows!));
      expect(shows!.at(-1)!.looks, tell(shows!)).toMatchObject([{ drawn: 1, pictures: ["bunny"] }]);
    }, 120_000);

    test("is at its settled look after a click during the line, a step back, a loaded save, the preview and Replay beat", async () => {
      const line = "[[show portrait bunny after 0.4s]] Quietly.";
      const source = story(layout, styles, lines(line));
      const settled = [{ drawn: 1, pictures: ["bunny"], presence: null }];
      for (const ms of [200, 700]) {
        await open(source, true, async (page) => {
          await call(page, "advance", ".portrait", 900);
          const frames = await call<Frame[]>(page, "cut", ".portrait", ms, 900);
          for (const { looks } of frames) {
            expect(looks, `click at ${ms} ms: ${tell(frames)}`).toMatchObject(settled);
          }
          await call(page, "advance", ".portrait", 300);
          expect(await call<Look[]>(page, "stepBack", ".portrait"), "step back").toMatchObject(settled);
          expect(await call<Look[]>(page, "loadSave", source, css, ".portrait"), "loaded save").toMatchObject(settled);
        });
      }
      await open(source, false, async (page) => {
        const at = source.split("\n").findIndex((each) => each.includes(line));
        expect(await call<Look[]>(page, "preview", at, ".portrait"), "preview").toMatchObject(settled);
        const frames = await call<Frame[]>(page, "replayBeat", at - 1, at, ".portrait", 3000);
        expect(partly(showing(frames, "bunny")).length, tell(frames)).toBeGreaterThan(5);
        const last = frames.findLastIndex(({ playing }) => playing);
        expect(partly(showing(frames.slice(last + 1), "bunny")), tell(frames)).toEqual([]);
        expect(frames.at(-1)!.looks, tell(frames)).toMatchObject(settled);
      });
    }, 180_000);
  });

  describe("a line that shows a portrait and hides or animates it too (I-3854)", () => {
    const SHOWING = "RAFFLES: [[show portrait raffles]] Follow me.";
    const HIDDEN = "[[hide portrait]] They slip out.";
    const LATE_HIDE = `${FADES}

override animation.hide {
  keyframes { { opacity = "0" } }
  timing { delay = 0.6, duration = 0 }
}`;
    const BESIDE_BACKDROP = `backdrop { image }
  ${LAYER}`;
    const AFTER_BACKDROP = "[[show portrait raffles after 0.1s]] [[show backdrop bunny over 0.5s wait]] <speed=0>Hi. [[hide portrait]]";
    const FRAMES_TO_START = 5;
    type Turn = [from: number, to: number, look: number | "fades in" | "fades out"];
    const turns: [name: string, layout: string, styles: string, lines: string[], turns: Turn[]][] = [
      ["a bare show whose transition names no animation", LAYER, FADES, [SHOWING, HIDDEN, "Quietly now. [[show portrait using broken]]"], [[0, 200, 0], [400, 900, "fades in"], [1300, 1600, 1]]],
      ["a show after the words that starts before a show from the line's start", CLEARED, FADES, [SHOWING, "They slip out.", "[[show portrait raffles after 1s]] Hi. [[show portrait bunny]]"], [[250, 700, "fades in"], [900, 1600, 1]]],
      ["a show behind the words that starts before the hide it follows", LAYER, FADES, [SHOWING, "[[hide portrait after 0.8s]] Hi. [[show portrait bunny]]"], [[0, 1600, 1]]],
      ["a show that starts before the hide it follows, whose own animation starts late", LAYER, LATE_HIDE, [SHOWING, "[[hide portrait]] [[show portrait bunny after 0.2s]] Quietly."], [[0, 1600, 1]]],
      ["two later shows with a hide between them, with a transition", LAYER, FADES, [SHOWING, HIDDEN, "[[show portrait raffles after 0.2s]] [[hide portrait after 0.5s]] [[show portrait bunny after 0.9s]] Quietly."], [[0, 190, 0], [290, 480, "fades in"], [600, 890, 0], [980, 1450, "fades in"], [1650, 1800, 1]]],
      ["two later shows with a hide between them, with an animation", LAYER, POPS, [SHOWING, HIDDEN, "[[show portrait raffles after 0.2s]] [[hide portrait after 0.5s]] [[show portrait bunny after 0.9s]] Quietly."], [[0, 190, 0], [290, 480, "fades in"], [600, 890, 0], [980, 1600, "fades in"], [1850, 2000, 1]]],
      ["a show at the start, a hide and a later show, with a transition", LAYER, FADES, [SHOWING, HIDDEN, "[[show portrait raffles]] [[hide portrait after 0.4s]] [[show portrait bunny after 0.7s]] Quietly."], [[80, 380, "fades in"], [500, 690, 0], [800, 1250, "fades in"], [1450, 1600, 1]]],
      ["a show at the start, a hide and a later show, with an animation", LAYER, POPS, [SHOWING, HIDDEN, "[[show portrait raffles]] [[hide portrait after 0.4s]] [[show portrait bunny after 0.7s]] Quietly."], [[80, 380, "fades in"], [500, 690, 0], [800, 1400, "fades in"], [1650, 1800, 1]]],
      ["a show at the start that a timed hide ends", LAYER, POPS, [SHOWING, HIDDEN, "[[show portrait raffles]] [[hide portrait after 0.4s over 0.3s]] Quietly."], [[80, 380, "fades in"], [500, 700, "fades out"], [850, 1600, 0]]],
      ["a show at the start and an animation that dims the portrait later", LAYER, FADES, [SHOWING, HIDDEN, "[[show portrait raffles]] [[animate portrait with dim after 0.2s]] Quietly."], [[80, 550, "fades in"], [1200, 1600, 0.5]]],
      ["an animation that dims the portrait while it waits for its show", LAYER, FADES, [SHOWING, HIDDEN, "[[animate portrait with dim]] [[show portrait bunny after 0.4s]] Quietly."], [[0, 390, 0], [500, 950, "fades in"], [1150, 1600, 1]]],
      ["an animation that dims the portrait at the moment its show starts", LAYER, FADES, [SHOWING, HIDDEN, "[[animate portrait with dim after 0.4s]] [[show portrait bunny after 0.4s]] Quietly."], [[0, 390, 0], [500, 950, "fades in"], [1150, 1600, 1]]],
      ["a hide after words that wait for a backdrop, with a transition", BESIDE_BACKDROP, FADES, [SHOWING, HIDDEN, AFTER_BACKDROP], [[0, 90, 0], [200, 480, "fades in"], [620, 1600, 0]]],
      ["a hide after words that wait for a backdrop, with an animation", BESIDE_BACKDROP, POPS, [SHOWING, HIDDEN, AFTER_BACKDROP], [[0, 90, 0], [200, 480, "fades in"], [620, 1600, 0]]],
      ["a line that clears the portrait before its show starts", CLEARED, FADES, [SHOWING, "They slip out.", "[[show portrait bunny after 1s]] <speed=0>Hi. >>", "They look around."], [[0, 1600, 0]]],
      ["a line that hides the portrait later before its show starts", LAYER, FADES, [SHOWING, HIDDEN, "[[show portrait bunny after 1s]] <speed=0>Hi. >>", "[[hide portrait after 0.4s]] Quietly."], [[0, 1600, 0]]],
      ["a line that shows the portrait before the last line's show starts", LAYER, FADES, [SHOWING, HIDDEN, "[[show portrait bunny after 1.5s]] <speed=0>Hi. >>", "[[show portrait raffles]] Quietly."], [[200, 600, "fades in"], [900, 1800, 1]]],
      ["a line that shows the portrait later, before the last line's show starts", LAYER, FADES, [SHOWING, HIDDEN, "[[show portrait bunny after 1.5s]] <speed=0>Hi. >>", "[[show portrait raffles after 0.5s]] Quietly."], [[0, 480, 0], [700, 1100, "fades in"], [1350, 1800, 1]]],
    ];

    test.each(turns)("%s", async (_, layout, styles, lines, expected) => {
      const auto = lines.findIndex((line) => line.endsWith(">>"));
      const shows = await played(story(layout, styles, lines), auto < 0 ? lines.length - 1 : auto, 2200);
      const frames = shows.at(-1)!;
      const told = tell(frames);
      const underWay = frames[FRAMES_TO_START]!.at;
      for (const [written, to, look] of expected) {
        const from = look === "fades in" ? Math.max(written, underWay) : written;
        const drawn = frames.filter(({ at }) => at >= from && at <= to).map(({ looks }) => Math.max(0, ...looks.map((each) => each.drawn)));
        const during = `from ${from} to ${to} ms: ${told}`;
        expect(drawn.length, during).toBeGreaterThan(3);
        if (typeof look === "number") {
          expect(Math.min(...drawn), during).toBeCloseTo(look, 5);
          expect(Math.max(...drawn), during).toBeCloseTo(look, 5);
        } else {
          expect(drawn.every((each) => each > 0 && each < 1), during).toBe(true);
          expect(new Set(drawn).size, during).toBeGreaterThan(3);
          expectRises(look === "fades in" ? drawn : drawn.reverse(), during);
        }
      }
      expect(frames.at(-1)!.looks.every(({ presence }) => presence === null), told).toBe(true);
    }, 120_000);

    test.each([
      ["a transition", FADES],
      ["an animation in `@initial`", POPS],
      ["an animation in `@show`", SHOW_POPS],
    ])("a timed hide that starts while the portrait fades in by %s fades it out from there", async (_, styles) => {
      const source = story(LAYER, styles, [SHOWING, HIDDEN, "[[show portrait raffles]] [[hide portrait after 0.15s over 0.8s]] Quietly."]);
      const [, frames] = await played(source, 2, 1600);
      const told = tell(frames!);
      const drawn = (from: number, to: number) => frames!.filter(({ at }) => at >= from && at <= to).map(({ looks }) => looks[0]!.drawn);
      const leaving = drawn(220, 900);
      expect(Math.max(...drawn(0, 1600)), told).toBeLessThan(0.45);
      expect(leaving.length, told).toBeGreaterThan(3);
      expect(Math.min(...leaving), told).toBeGreaterThan(0);
      expectRises(leaving.reverse(), told);
      expect(new Set(drawn(1100, 1600)), told).toEqual(new Set([0]));
    }, 120_000);

    test.each([
      ["whose `@initial` has no transition", STEPS_IN, "[[show portrait bunny after 0.4s]] Hi."],
      ["with no `@initial`", FAINT, "[[show portrait bunny after 0.4s]] Hi."],
      ["shown for a length of its own", FADES, "[[show portrait after 0.3s over 0.2s]] Hi."],
    ])("Replay beat ends after a later show of a portrait %s", async (_, styles, shows) => {
      const source = story(LAYER, styles, [SHOWING, HIDDEN, shows]);
      const lines = source.split("\n");
      const line = (text: string) => lines.findIndex((each) => each.includes(text));
      const frames = await open(source, false, (page) =>
        call<Frame[]>(page, "replayBeat", line(HIDDEN), line(shows), ".portrait", 6000),
      );
      expect(frames.some(({ playing }) => playing), tell(frames)).toBe(true);
      expect(frames.at(-1)!.playing, tell(frames)).toBe(false);
      expect(frames.at(-1)!.looks[0]!.presence, tell(frames)).toBe(null);
    }, 120_000);

    test("a player that connects again while the portrait waits shows it settled, and nothing plays on", async () => {
      const source = story(LAYER, FADES, [SHOWING, HIDDEN, "[[show portrait bunny after 0.8s]] Quietly."]);
      await open(source, true, async (page) => {
        await call(page, "advance", ".portrait", 900);
        const { frames, motionEnded } = await call<{ frames: Frame[]; motionEnded: boolean }>(page, "reconnect", ".portrait", 200, 1200);
        expect(partly(frames.map(({ looks }) => looks[0]!)), tell(frames)).toEqual([]);
        expect(frames.every(({ looks }) => looks[0]!.presence === null), tell(frames)).toBe(true);
        expect(frames.at(-1)!.looks, tell(frames)).toMatchObject([{ drawn: 1, pictures: ["bunny"] }]);
        expect(motionEnded).toBe(true);
      });
    }, 120_000);
  });

  test("a portrait that the author's own animation took to 0 was never hidden, so a later show brings it back at once", async () => {
    const source = story(LAYER, FADES, [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "[[animate portrait with vanish]] They slip out.",
      "[[show portrait bunny after 0.3s]] Quietly.",
    ]);
    const [, shows] = await played(source, 2, 900);
    expect(new Set(shows!.map(({ looks }) => looks[0]!.drawn)), tell(shows!)).toEqual(new Set([0, 1]));
    expect(shows!.at(-1)!.looks[0], tell(shows!)).toMatchObject({ drawn: 1, pictures: ["bunny"] });
  }, 120_000);

  test("a show that plays back and forth ends on the portrait's own opacity, with no jump", async () => {
    const styles = `${FAINT}

override animation.show {
  keyframes { { opacity = "0" }, { opacity = "1" } }
  timing { duration = 0.2, iterations = 3, direction = "alternate", easing = "linear" }
}`;
    const source = story(LAYER, styles, [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "[[hide portrait]] They slip out.",
      "[[show portrait]] Quietly.",
    ]);
    const [, shows] = await played(source, 2, 1200);
    const drawn = showing(shows!, "raffles").map((look) => look.drawn);
    expect(Math.max(...drawn), tell(shows!)).toBeLessThan(0.601);
    expect(partly(showing(shows!, "raffles")).length, tell(shows!)).toBeGreaterThan(5);
    expect(drawn.at(-1), tell(shows!)).toBeCloseTo(0.6, 5);
  }, 120_000);

  const wave = async (timing: string) => {
    const styles = `${FAINT}

override animation.wave {
  keyframes { { opacity = "0" }, { opacity = "1" } }
  timing { duration = 0.4, ${timing}, easing = "linear" }
}`;
    const source = story(LAYER, styles, [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "[[hide portrait]] They slip out.",
      "[[show portrait using wave]] Quietly.",
    ]);
    const [, shows] = await played(source, 2, 1200);
    return { values: showing(shows!, "raffles").map(({ opacity }) => opacity), told: tell(shows!) };
  };

  test.each([
    'iterations = 1, direction = "reverse"',
    'iterations = 2, direction = "alternate"',
  ])("a show with `%s` ends on the portrait's own opacity, with no jump", async (timing) => {
    const { values, told } = await wave(timing);
    const last = values.findLastIndex((value) => Math.abs(value - 0.6) > 0.001);
    expect(last, told).toBeGreaterThan(5);
    expect(Math.abs(values[last]! - 0.6), told).toBeLessThan(0.08);
    expect(values.at(-1), told).toBeCloseTo(0.6, 5);
  }, 120_000);

  test("a show that stops partway through its animation plays it as written, then leaves the portrait at its own opacity", async () => {
    const { values, told } = await wave("iterations = 1.5");
    expect(Math.max(...values), told).toBeGreaterThan(0.85);
    expect(values.at(-1), told).toBeCloseTo(0.6, 5);
  }, 120_000);

  test("Replay beat goes on until a portrait shown with `after` has faded in", async () => {
    const source = story(LAYER, FADES.replace("0.6s", "1.5s"), [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "[[hide portrait]] They slip out.",
      "[[show portrait bunny after 0.3s]] Hi.",
    ]);
    const lines = source.split("\n");
    const line = (text: string) => lines.findIndex((each) => each.includes(text));
    const frames = await open(source, false, (page) =>
      call<Frame[]>(page, "replayBeat", line("They slip out."), line("after 0.3s"), ".portrait", 3500),
    );
    const last = frames.findLastIndex(({ playing }) => playing);
    expect(last, tell(frames)).toBeGreaterThan(5);
    expect(partly(showing(frames.slice(0, last), "bunny")).length, tell(frames)).toBeGreaterThan(5);
    expect(partly(showing(frames.slice(last + 1), "bunny")), tell(frames)).toEqual([]);
    expect(frames.at(-1)!.looks[0]!.drawn, tell(frames)).toBe(1);
  }, 120_000);

  test("a write that covers an endless animation with its own show settles", async () => {
    const source = story(LAYER, "", ["RAFFLES: [[show portrait raffles]] Follow me.", "They leave."]);
    const blinks = { control: "animate", with: [{ name: "blink" }] };
    const shows = { control: "show", assets: ["bunny"] };
    expect(await open(source, true, (page) => call<boolean>(page, "settles", "portrait", [blinks, shows], 1000))).toBe(true);
  }, 120_000);

  test.each([
    ["0.6", FAINT, 0.6],
    ["1 with fades", FADES, 1],
  ])("a portrait styled at %s that one line hides and shows again fades back in from nothing", async (_, styles, settled) => {
    const source = story(LAYER, styles, [
      "RAFFLES: [[show portrait raffles]] Follow me.",
      "[[hide portrait]] [[show portrait over 0.2s]] They blink.",
    ]);
    const [shows] = await played(source, 1, 800);
    const all = showing(shows!, "raffles").map((look) => look.drawn);
    const drawn = all.slice(all.findIndex((opacity) => opacity < settled - 0.01));
    expect(drawn[0], tell(shows!)).toBeLessThan(settled / 2);
    expect(drawn.filter((opacity) => opacity > 0 && opacity < settled).length, tell(shows!)).toBeGreaterThan(2);
    expectRises(drawn, tell(shows!));
    expect(drawn.at(-1), tell(shows!)).toBeCloseTo(settled, 5);
  }, 120_000);

  test("a second picture shown while the portrait's `@initial` animation plays leaves that animation playing", async () => {
    const styles = `override style.main {
  (>> portrait) {
    (@initial) { animation = "pop" }
  }
}`;
    const source = story(LAYER, styles, ["They slip out.", "[[show portrait raffles]] Quietly now."]);
    const frames = await open(source, true, (page) =>
      call<Frame[]>(page, "interrupt", ".portrait", 400, "portrait", "bunny"),
    );
    const looks = showing(frames, "bunny");
    expect(partly(looks).length, tell(frames)).toBeGreaterThan(2);
    expectRises(looks.map(({ drawn }) => drawn), tell(frames));
    expect(looks.at(-1)!.drawn, tell(frames)).toBe(1);
  }, 120_000);

  test("an author's own `define animation.show` plays on the picture itself", async () => {
    const styles = `override animation.show {
  keyframes { { opacity = "0" }, { opacity = "0.8" } }
  timing { duration = 0.6, easing = "linear" }
}`;
    const source = story(LAYER, styles, ["RAFFLES: [[show portrait raffles]] Follow me.", "[[show portrait bunny]] Quietly."]);
    const [frames] = await played(source, 1, 1200);
    const looks = showing(frames!, "bunny");
    expect(new Set(looks.map(({ opacity }) => opacity)), tell(frames!)).toEqual(new Set([1]));
    expect(partly(looks).length, tell(frames!)).toBeGreaterThan(2);
    expect(looks.at(-1)!.drawn, tell(frames!)).toBeCloseTo(0.8, 5);
  }, 120_000);
});

describe("in Chromium, a preview, a step back and a loaded save show a portrait at its settled look (I-2871)", () => {
  const LINES: [line: string, picture: string | undefined, of: number][] = [
    ["RAFFLES: [[show portrait raffles]] Follow me.", "raffles", 1],
    ["[[hide portrait]] They slip out.", undefined, 0],
    ["[[show portrait bunny]] Quietly.", "bunny", 1],
    ["[[hide portrait]] Gone.", undefined, 0],
    ["[[show portrait]] Back again.", "bunny", 1],
  ];

  describe.each([
    ["with fades", FADES, 1],
    ["at 0.6", FAINT, 0.6],
  ])("styled %s", (_, styles, settled) => {
    const source = story(LAYER, styles, LINES.map(([line]) => line));
    const lineOf = (text: string) => source.split("\n").findIndex((line) => line.includes(text));

    const expectSettled = (looks: Look[], [line, picture, of]: (typeof LINES)[number], how: string) => {
      const told = `${how} ${line}: ${JSON.stringify(looks)}`;
      expect(Math.max(0, ...looks.map(({ drawn }) => drawn)), told).toBeCloseTo(settled * of, 5);
      if (picture) {
        expect(looks[0]!.pictures, told).toEqual([picture]);
      }
      expect(looks.every(({ presence }) => presence == null), told).toBe(true);
    };

    test("in the preview, on lines clicked in any order", async () => {
      await open(source, false, async (page) => {
        for (const line of [...LINES, ...[...LINES].reverse(), LINES[2]!, LINES[1]!, LINES[4]!]) {
          expectSettled(await call<Look[]>(page, "preview", lineOf(line[0]), ".portrait"), line, "preview");
        }
      });
    }, 180_000);

    test("after a step back", async () => {
      await open(source, true, async (page) => {
        for (let i = 1; i < LINES.length; i += 1) {
          await call(page, "advance", ".portrait", 900);
        }
        for (const line of [...LINES].reverse().slice(1)) {
          expectSettled(await call<Look[]>(page, "stepBack", ".portrait"), line, "step back");
        }
      });
    }, 180_000);

    test("after a save loads", async () => {
      for (const at of [0, 1, 2, 4]) {
        await open(source, true, async (page) => {
          for (let i = 0; i < at; i += 1) {
            await call(page, "advance", ".portrait", 900);
          }
          expectSettled(await call<Look[]>(page, "loadSave", source, css, ".portrait"), LINES[at]!, "loaded save");
        });
      }
    }, 180_000);
  });
});
