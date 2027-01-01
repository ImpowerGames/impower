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

const slides = (target: string) => `override style.main {
  (>> ${target}) {
    opacity = 1
    (@initial) { opacity = 0, translate = "0 60px" }
    (@hide) { opacity = 0, translate = "0 60px" }
    transition = "opacity 0.3s linear, translate 0.3s linear"
  }
}`;

const story = (target: string, styles: string, lines: string[]) => `override config.ui {
  layouts_initial = { }
}

define image.raffles {
  src = "https://example.com/raffles.png"
}

define image.bunny {
  src = "https://example.com/bunny.png"
}

define animation.vanish {
  keyframes { { opacity = "0" } }
  timing { duration = 0 }
}

define animation.dim {
  keyframes { { opacity = "0.5" } }
  timing { duration = 0 }
}

define animation.squash {
  keyframes { { transform = "scale(0.5)" } }
  timing { duration = 0 }
}

replace layout main {
  ${target} { image }
  content #kind=action #clear { text }
}

${styles}

scene start
${lines.map((line) => `  ${line}`).join("\n")}
end
`;

const linesFor = (target: string) => [
  `[[show ${target} raffles]] Raffles is here.`,
  `[[hide ${target}]] Raffles leaves.`,
  `[[show ${target} bunny]] Bunny is here.`,
  `[[hide ${target}]] Bunny leaves.`,
  `[[show ${target} raffles]] Raffles again.`,
];

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "shown-after-hide-"));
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

type CollectGarbage = () => Promise<void>;

async function open<T>(
  source: string,
  play: boolean,
  run: (page: Page, collectGarbage: CollectGarbage) => Promise<T>,
  prepare: (page: Page) => Promise<void> = async () => {},
): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await prepare(page);
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "pictureProbe" in window);
    const session = await context.newCDPSession(page);
    await call(page, "boot", source, css, play);
    return await run(page, async () => {
      await call(page, "pauseBriefly");
      for (let i = 0; i < 2; i += 1) {
        await session.send("HeapProfiler.collectGarbage");
      }
    });
  } finally {
    await context.close();
  }
}

const drawn = (looks: Look[]) => Math.max(0, ...looks.map((look) => look.drawn));

const lineOf = (source: string, text: string) => source.split("\n").findIndex((line) => line.includes(text));

describe.each(["portrait", "backdrop"])("in Chromium, a %s shown after a hide is on screen once the browser has collected the hide's animation (I-4185)", (target) => {
  const selector = `.${target}`;
  const lines = linesFor(target);

  describe.each([
    ["with its own `@initial` and `@hide`", slides(target)],
    ["with no style of its own", ""],
  ])("%s", (_, styles) => {
    const source = story(target, styles, lines);

    test("in play", async () => {
      await open(source, true, async (page, collectGarbage) => {
        for (const [i, line] of lines.slice(1).entries()) {
          const frames = await call<Frame[]>(page, "advance", selector, 700);
          expect(drawn(frames.at(-1)!.looks), line).toBe(i % 2);
          await collectGarbage();
        }
      });
    }, 120_000);

    test("on lines previewed in any order, and more than once", async () => {
      await open(source, false, async (page, collectGarbage) => {
        for (const i of [0, 1, 3, 1, 2, 3, 0, 1, 4, 3, 2]) {
          const looks = await call<Look[]>(page, "preview", lineOf(source, lines[i]!), selector);
          expect(drawn(looks), lines[i]).toBe(i % 2 === 0 ? 1 : 0);
          await collectGarbage();
        }
      });
    }, 120_000);

    test("after steps back", async () => {
      await open(source, true, async (page, collectGarbage) => {
        for (let i = 1; i < lines.length; i += 1) {
          await call(page, "advance", selector, 700);
          await collectGarbage();
        }
        for (let i = lines.length - 2; i >= 0; i -= 1) {
          expect(drawn(await call<Look[]>(page, "stepBack", selector)), lines[i]).toBe(i % 2 === 0 ? 1 : 0);
          await collectGarbage();
        }
      });
    }, 120_000);
  });
});

describe("in Chromium, the animations that lines leave on an element (I-4185)", () => {
  const record = async (page: Page): Promise<void> => {
    await page.addInitScript(() => {
      const made: Animation[] = [];
      (window as any).made = made;
      window.Animation = class extends Animation {
        constructor(...args: ConstructorParameters<typeof Animation>) {
          super(...args);
          made.push(this);
        }
      };
    });
  };

  const left = (page: Page) =>
    page.evaluate(() => {
      const portrait = document.querySelector("#game-ui .portrait")!;
      const made = ((window as any).made as Animation[]).filter(
        (animation) => (animation.effect as KeyframeEffect | null)?.target === portrait,
      );
      return {
        replaced: made.filter(({ replaceState }) => replaceState === "removed").length,
        replacedAndNotEnded: made.filter(({ replaceState, playState }) => replaceState === "removed" && playState !== "idle").length,
        listed: portrait.getAnimations().length,
      };
    });

  test("each one that a later one replaced has ended, and they do not add up", async () => {
    const source = story("portrait", slides("portrait"), [
      "[[show portrait raffles]] Raffles is here.",
      ...Array.from({ length: 6 }, (_, i) => `[[animate portrait with ${i % 2 ? "vanish" : "dim"}]] Beat ${i}.`),
      "[[show portrait bunny]] Bunny is here.",
    ]);
    await open(
      source,
      true,
      async (page) => {
        for (let i = 0; i < 6; i += 1) {
          await call(page, "advance", ".portrait", 200);
        }
        const hidden = await left(page);
        expect(hidden.replaced).toBeGreaterThan(0);
        expect(hidden.replacedAndNotEnded).toBe(0);
        expect(hidden.listed).toBe(1);
        const frames = await call<Frame[]>(page, "advance", ".portrait", 700);
        expect(drawn(frames.at(-1)!.looks)).toBe(1);
      },
      record,
    );
  }, 120_000);

  test("one whose opacity waits for the portrait to arrive still sets it afterwards", async () => {
    const source = story("portrait", slides("portrait"), [
      "[[show portrait raffles]] Raffles is here.",
      "[[hide portrait]] Raffles leaves.",
      "[[show portrait bunny after 0.2s]] [[animate portrait with dim]] [[animate portrait with squash]] Bunny is here.",
    ]);
    await open(
      source,
      true,
      async (page) => {
        await call(page, "advance", ".portrait", 700);
        const frames = await call<Frame[]>(page, "advance", ".portrait", 1000);
        expect(drawn(frames.at(-1)!.looks)).toBe(0.5);
        const { replaced, replacedAndNotEnded } = await left(page);
        expect(replaced).toBeGreaterThan(0);
        expect(replacedAndNotEnded).toBe(0);
      },
      record,
    );
  }, 120_000);

  test("one whose opacity waits for an arrival that a second show cuts short has ended", async () => {
    const source = story("portrait", slides("portrait"), [
      "[[show portrait raffles]] Raffles is here.",
      "[[hide portrait]] Raffles leaves.",
      "[[show portrait bunny after 0.2s]] [[animate portrait with dim]] [[animate portrait with squash]] [[show portrait raffles after 0.4s]] Raffles is back.",
    ]);
    await open(
      source,
      true,
      async (page) => {
        await call(page, "advance", ".portrait", 700);
        const frames = await call<Frame[]>(page, "advance", ".portrait", 1000);
        expect(drawn(frames.at(-1)!.looks)).toBe(1);
        const { replaced, replacedAndNotEnded } = await left(page);
        expect(replaced).toBeGreaterThan(0);
        expect(replacedAndNotEnded).toBe(0);
      },
      record,
    );
  }, 120_000);

  test("one that moves to a redrawn picture is still there once the browser has collected garbage", async () => {
    await open(story("portrait", "", linesFor("portrait")), true, async (page, collectGarbage) => {
      await call(page, "moveHiddenPicture");
      await collectGarbage();
      const moved = await page.evaluate(() => {
        const picture = document.querySelector("#moved")!;
        const listed = picture.getAnimations();
        const hidden = getComputedStyle(picture).opacity;
        listed.forEach((animation) => animation.cancel());
        return { listed: listed.length, hidden, shown: getComputedStyle(picture).opacity };
      });
      expect(moved).toEqual({ listed: 1, hidden: "0", shown: "1" });
    });
  }, 120_000);
});
