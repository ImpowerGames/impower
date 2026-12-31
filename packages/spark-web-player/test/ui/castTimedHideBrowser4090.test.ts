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

const LAYER = "portrait { image }";

const CAST = "cast { template.actor { portrait { image } } }";

const TALKING_CAST = "cast { template.actor { portrait { image } content #kind=dialogue #clear { text } } }";

const TWO_PICTURES = "cast { template.actor { portrait { image } prop { image } } }";

const fading = (name: string) => `override style.stage {
  (>> ${name}) {
    opacity = 1
    transition = "opacity 0.3s linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}
`;

const FADES = fading("portrait") + fading("actor");

const story = (portrait: string, lines: string[], styles = "") => `override config.ui {
  layouts_initial = { }
}

define character.mia {
  name = "MIA"
}

define character.leo {
  name = "LEO"
}

define image.mia {
  src = "https://example.com/mia.png"
}

define image.leo {
  src = "https://example.com/leo.png"
}

replace layout stage {
  ${portrait}
}
replace layout main {
  content #kind=dialogue #clear { text }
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
  outDir = mkdtempSync(join(tmpdir(), "cast-timed-hide-"));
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

async function open<T>(source: string, run: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "pictureProbe" in window);
    await call(page, "boot", source, css, true);
    return await run(page);
  } finally {
    await context.close();
  }
}

const drawnOf = (looks: Look[], picture?: string) =>
  Math.max(0, ...looks.filter(({ pictures }) => !picture || pictures.includes(picture)).map(({ drawn }) => drawn));

const tell = (frames: Frame[]) =>
  frames.map(({ at, looks }) => `${Math.round(at)} ms ${looks.map((l) => `[${l.pictures}] ${l.drawn}`).join(" | ")}`).join("\n");

const drawnBetween = (frames: Frame[], from: number, to: number, picture?: string): number[] => {
  const drawn = frames.filter(({ at }) => at >= from && at <= to).map(({ looks }) => drawnOf(looks, picture));
  expect(drawn.length, `from ${from} to ${to} ms: ${tell(frames)}`).toBeGreaterThan(3);
  return drawn;
};

const expectFalls = (drawn: number[], told: string) => {
  expect(new Set(drawn).size, told).toBeGreaterThan(5);
  for (let i = 1; i < drawn.length; i += 1) {
    expect(drawn[i], told).toBeLessThanOrEqual(drawn[i - 1]! + 0.001);
  }
};

const SHOWING = "MIA: [[show portrait mia]] Follow me.";
const LEO = "LEO: [[show portrait leo]] Wait.";

describe.each([
  ["a cast", CAST],
  ["a plain layer", LAYER],
])("in Chromium, a timed hide in %s (I-4090)", (_, portrait) => {
  const targets = portrait === CAST ? ["portrait", "mia"] : ["portrait"];

  test.each(targets)("`[[hide %s after 0.5s]]` keeps the portrait until the delay is over", async (target) => {
    await open(story(portrait, [SHOWING, `[[hide ${target} after 0.5s]] Quietly.`]), async (page) => {
      const frames = await call<Frame[]>(page, "advance", ".portrait", 1000);
      const told = tell(frames);
      expect(new Set(drawnBetween(frames, 0, 420)), told).toEqual(new Set([1]));
      expect(new Set(drawnBetween(frames, 720, 1000)), told).toEqual(new Set([0]));
    });
  }, 120_000);

  test.each(targets)("`[[hide %s over 0.5s]]` fades the portrait", async (target) => {
    await open(story(portrait, [SHOWING, `[[hide ${target} over 0.5s]] Quietly.`]), async (page) => {
      const frames = await call<Frame[]>(page, "advance", ".portrait", 1000);
      const told = tell(frames);
      expectFalls(drawnBetween(frames, 0, 1000), told);
      expect(new Set(drawnBetween(frames, 720, 1000)), told).toEqual(new Set([0]));
    });
  }, 120_000);

  test("a line that shows a portrait and hides it after 0.5s keeps it for that time", async () => {
    await open(story(portrait, ["Nobody yet.", "[[show portrait mia]] [[hide portrait after 0.5s]] A glimpse."]), async (page) => {
      const frames = await call<Frame[]>(page, "advance", ".portrait", 1000);
      expect(new Set(drawnBetween(frames, 180, 420)), tell(frames)).toEqual(new Set([1]));
      expect(new Set(drawnBetween(frames, 720, 1000)), tell(frames)).toEqual(new Set([0]));
    });
  }, 120_000);

  test("a second hide with no time, on the next line, ends the fade of the first", async () => {
    await open(story(portrait, [SHOWING, "[[hide portrait over 4s]] Quietly.", "[[hide portrait]] Nobody sees."]), async (page) => {
      const fading = await call<Frame[]>(page, "advanceAndHold", ".portrait", 300);
      expect(drawnOf(fading.at(-1)!.looks), tell(fading)).toBeGreaterThan(0.6);
      const frames = await call<Frame[]>(page, "advance", ".portrait", 500);
      expect(frames[0]!.looks.length, tell(frames)).toBe(1);
      expect(drawnOf(frames[0]!.looks), tell(frames)).toBeGreaterThan(0);
      expect(new Set(drawnBetween(frames, 180, 500)), tell(frames)).toEqual(new Set([0]));
    });
  }, 120_000);

  test.each(["after 0.3s", "over 0.3s"])("a second hide %s, on the next line, takes the place of the first", async (clause) => {
    await open(story(portrait, [SHOWING, "[[hide portrait over 4s]] Quietly.", `[[hide portrait ${clause}]] Next.`]), async (page) => {
      await call(page, "advanceAndHold", ".portrait", 200);
      const frames = await call<Frame[]>(page, "advance", ".portrait", 900);
      expect(Math.min(...drawnBetween(frames, 0, 80)), tell(frames)).toBeGreaterThan(0.4);
      expect(new Set(drawnBetween(frames, 520, 900)), tell(frames)).toEqual(new Set([0]));
      expect(await page.evaluate(() => document.querySelectorAll("#game-ui .portrait").length), tell(frames)).toBe(portrait === CAST ? 0 : 1);
    });
  }, 120_000);

  test("a hide with no time removes the portrait as the line starts", async () => {
    await open(story(portrait, [SHOWING, "[[hide portrait]] Quietly."]), async (page) => {
      const frames = await call<Frame[]>(page, "advance", ".portrait", 600);
      expect(new Set(drawnBetween(frames, 180, 600)), tell(frames)).toEqual(new Set([0]));
    });
  }, 120_000);
});

describe("in Chromium, a cast's card during and after a timed hide (I-4090)", () => {
  const wordsIn = (page: Page) =>
    page.evaluate(() => [...document.querySelectorAll("#game-ui .actor .content")].map((el) => el.textContent).join("|"));

  const cards = (page: Page) => page.evaluate(() => document.querySelectorAll("#game-ui .portrait").length);

  test("the card leaves the page once its hide has ended", async () => {
    await open(story(CAST, [SHOWING, "[[hide portrait after 0.3s]] Quietly."]), async (page) => {
      const frames = await call<Frame[]>(page, "advance", ".portrait", 900);
      expect(frames.find(({ at }) => at > 100)!.looks.length, tell(frames)).toBe(1);
      expect(await cards(page), tell(frames)).toBe(0);
    });
  }, 120_000);

  test("a card whose style fades it out leaves the page too", async () => {
    await open(story(CAST, [SHOWING, "[[hide portrait after 0.4s]] Quietly."], FADES), async (page) => {
      const frames = await call<Frame[]>(page, "advance", ".portrait", 1300);
      expect(new Set(drawnBetween(frames, 0, 320)), tell(frames)).toEqual(new Set([1]));
      expect(await cards(page), tell(frames)).toBe(0);
    });
  }, 120_000);

  test("a card kept by its words goes on fading when the next line drops it for another character", async () => {
    await open(story(TALKING_CAST, [SHOWING, "MIA: [[hide portrait over 2s]] Goodbye.", LEO]), async (page) => {
      await call(page, "advanceAndHold", ".portrait", 300);
      expect(await wordsIn(page)).toContain("Goodbye.");
      await call(page, "rest", 60);
      const frames = await call<Frame[]>(page, "advance", ".portrait", 2300);
      const told = tell(frames);
      expect(Math.min(...drawnBetween(frames, 100, 400, "mia")), told).toBeGreaterThan(0.3);
      expectFalls(drawnBetween(frames, 0, 2300, "mia"), told);
      expect(drawnOf(frames.at(-1)!.looks, "leo"), told).toBe(1);
      expect(await cards(page), told).toBe(1);
    });
  }, 120_000);

  test.each(["", "[[hide portrait]] ", "[[hide mia]] "])(
    "a character who comes back during a hide has one card, even with a style that fades it out: `%s[[show portrait mia]]`",
    async (hide) => {
      const lines = [SHOWING, "[[hide portrait over 4s]] Quietly.", `MIA: ${hide}[[show portrait mia]] Back.`];
      await open(story(CAST, lines, FADES), async (page) => {
        await call(page, "advance", ".portrait", 200);
        const frames = await call<Frame[]>(page, "advance", ".portrait", 900);
        expect(Math.max(...frames.filter(({ at }) => at > 60).map(({ looks }) => looks.length)), tell(frames)).toBe(1);
        expect(drawnOf(frames.at(-1)!.looks, "mia"), tell(frames)).toBe(1);
      });
    },
    120_000,
  );

  test("a hide with no time ends a running hide when the same line then shows another character", async () => {
    await open(story(CAST, [SHOWING, "[[hide portrait over 4s]] Quietly.", "[[hide portrait]] [[show portrait leo]] Leo is here."]), async (page) => {
      await call(page, "advance", ".portrait", 200);
      const frames = await call<Frame[]>(page, "advance", ".portrait", 600);
      expect(new Set(drawnBetween(frames, 180, 600, "mia")), tell(frames)).toEqual(new Set([0]));
      expect(drawnOf(frames.at(-1)!.looks, "leo"), tell(frames)).toBe(1);
    });
  }, 120_000);

  test("a line that shows and hides a character again during a hide has one card for them", async () => {
    await open(story(CAST, [SHOWING, "[[hide portrait over 4s]] Quietly.", "[[show portrait mia]] [[hide portrait after 0.5s]] A glimpse."]), async (page) => {
      await call(page, "advance", ".portrait", 200);
      const frames = await call<Frame[]>(page, "advance", ".portrait", 1000);
      expect(Math.max(...frames.filter(({ at }) => at > 60).map(({ looks }) => looks.length)), tell(frames)).toBe(1);
      expect(new Set(drawnBetween(frames, 180, 420)), tell(frames)).toEqual(new Set([1]));
      expect(await cards(page), tell(frames)).toBe(0);
    });
  }, 120_000);

  test.each(["Quietly.", "[[hide prop over 4s]] Quietly."])(
    "a hide of one picture on a card leaves the card's other picture fading: `[[hide portrait over 4s]] %s`",
    async (line) => {
      const lines = ["MIA: [[show portrait mia]] [[show prop mia]] Follow me.", `[[hide portrait over 4s]] ${line}`, "[[hide prop]] Bye."];
      for (const [selector, fades] of [[".portrait", true], [".prop", false]] as const) {
        await open(story(TWO_PICTURES, lines), async (page) => {
          await call(page, "advanceAndHold", selector, 200);
          const frames = await call<Frame[]>(page, "advance", selector, 600);
          const late = drawnBetween(frames, 180, 600);
          if (fades) {
            expect(Math.min(...late), tell(frames)).toBeGreaterThan(0.5);
          } else {
            expect(new Set(late), tell(frames)).toEqual(new Set([0]));
          }
        });
      }
    },
    120_000,
  );

  test.each(["MIA: [[hide portrait]] Next.", "MIA: [[hide mia]] Next."])(
    "a card kept by its words loses its fading picture at once on `%s`",
    async (line) => {
      await open(story(TALKING_CAST, [SHOWING, "MIA: [[hide portrait over 4s]] Goodbye.", line]), async (page) => {
        await call(page, "advanceAndHold", ".portrait", 200);
        expect(await wordsIn(page)).toContain("Goodbye.");
        const frames = await call<Frame[]>(page, "advance", ".portrait", 600);
        expect(drawnOf(frames[0]!.looks), tell(frames)).toBeGreaterThan(0.4);
        expect(new Set(drawnBetween(frames, 180, 600)), tell(frames)).toEqual(new Set([0]));
      });
    },
    120_000,
  );

  test("a hide of a character ends the fading picture of a card that its other picture keeps", async () => {
    const lines = ["MIA: [[show portrait mia]] [[show prop mia]] Follow me.", "[[hide portrait over 4s]] Quietly.", "[[hide mia]] [[show prop mia]] Next."];
    await open(story(TWO_PICTURES, lines), async (page) => {
      await call(page, "advance", ".portrait", 200);
      const frames = await call<Frame[]>(page, "advance", ".portrait", 600);
      expect(new Set(drawnBetween(frames, 180, 600)), tell(frames)).toEqual(new Set([0]));
      expect(drawnOf(await call<Look[]>(page, "looks", ".prop")), tell(frames)).toBe(1);
    });
  }, 120_000);

  test.each(["[[hide portrait over 0.3s]] Next.", "MIA: [[hide portrait over 0.3s]] Next.", "MIA: [[hide mia over 0.3s]] Next."])(
    "a card kept by its words takes the second hide of `%s`",
    async (line) => {
      await open(story(TALKING_CAST, [SHOWING, "MIA: [[hide portrait over 4s]] Goodbye.", line]), async (page) => {
        await call(page, "advanceAndHold", ".portrait", 200);
        expect(await wordsIn(page)).toContain("Goodbye.");
        const frames = await call<Frame[]>(page, "advance", ".portrait", 900);
        expect(Math.min(...drawnBetween(frames, 0, 80)), tell(frames)).toBeGreaterThan(0.4);
        expect(new Set(drawnBetween(frames, 520, 900)), tell(frames)).toEqual(new Set([0]));
      });
    },
    120_000,
  );

  test("a hide of one character leaves the other's card alone", async () => {
    await open(story(CAST, [SHOWING, LEO, "[[hide mia after 0.4s]] Quietly."]), async (page) => {
      await call(page, "advance", ".portrait", 600);
      const frames = await call<Frame[]>(page, "advance", ".portrait", 900);
      const told = tell(frames);
      expect(new Set(drawnBetween(frames, 0, 320, "mia")), told).toEqual(new Set([1]));
      expect(new Set(drawnBetween(frames, 620, 900, "mia")), told).toEqual(new Set([0]));
      expect(new Set(drawnBetween(frames, 0, 900, "leo")), told).toEqual(new Set([1]));
      expect(await cards(page), told).toBe(1);
    });
  }, 120_000);

  test.each(["after 0.6s", "over 0.6s"])("a click during a hide %s ends it, and the character comes back on one card", async (clause) => {
    await open(story(CAST, [SHOWING, `[[hide portrait ${clause}]] Quietly.`, "MIA: [[show portrait mia]] Back."]), async (page) => {
      await call(page, "cut", ".portrait", 200, 300);
      expect(await cards(page)).toBe(0);
      const back = await call<Frame[]>(page, "advance", ".portrait", 500);
      expect(back.at(-1)!.looks.map(({ pictures, drawn }) => [pictures, drawn]), tell(back)).toEqual([[["mia"], 1]]);
    });
  }, 120_000);

  test("a step back and a loaded save show the line's end", async () => {
    const source = story(CAST, [SHOWING, "[[hide portrait after 0.4s]] Quietly.", "Nobody sees."]);
    await open(source, async (page) => {
      await call(page, "advance", ".portrait", 200);
      await call(page, "advance", ".portrait", 300);
      expect(drawnOf(await call<Look[]>(page, "stepBack", ".portrait"))).toBe(0);
      expect(drawnOf(await call<Look[]>(page, "loadSave", source, css, ".portrait"))).toBe(0);
    });
  }, 120_000);
});
