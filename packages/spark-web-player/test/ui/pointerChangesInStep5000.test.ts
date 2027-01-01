// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { filmNumbered, type FilmedFrame } from "./harness/numberedFilm";
import { VM_IN_PAGE } from "./harness/vmInPage";

const FULL = 40;

const SMALL = 10;

const BUSY = 25;

const FADE_STEPS = 60;

const WIDTH_SLACK = 1;

const SNAPPED_CLIP_SLACK = 1.5;

const IN_BAR = 0.35;

const IN_OTHER = 2.05;

const PICTURES = [
  { name: "bunny", data: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" fill="#fff"/></svg>` },
];

const NARROWS = `transition = "width 0.5s linear"
  (@hovered) { width = "${SMALL}px" }`;

const CLIPS = `(@hovered) { animation = "narrow" }`;

const MOVES = `transition = "transform 0.5s linear"
  (@hovered) { transform = "translateY(20px)" }`;

const STORY = (hovered: { bar?: string; other?: string }) => `override config.ui {
  layouts_initial = { "main", "stage" }
}

replace layout main {
  content #kind=dialogue #clear { text }
}

replace layout stage {
  guest {
    image
    bar
  }
  other
}

override style.stage {
  (>> guest) {
    position = "absolute"
    left = 0
    top = 0
    width = "100px"
    height = "100px"
    background_color = "#ffffff"
    opacity = 1
  }
  (>> bar) {
    position = "absolute"
    left = "30px"
    top = 0
    width = "${FULL}px"
    height = "100px"
    background_color = "#204060"
    pointer_events = "auto"
    ${hovered.bar ?? ""}
  }
  (>> other) {
    position = "absolute"
    left = "200px"
    top = 0
    width = "100px"
    height = "100px"
    background_color = "#204060"
    pointer_events = "auto"
    ${hovered.other ?? ""}
  }
}

define animation.narrow {
  keyframes = { { clip_path = "inset(0 0 0 0)" }, { clip_path = "inset(0 ${FULL - SMALL}px 0 0)" } }
  timing {
    duration = 0.5
    easing = "linear"
    fill = "both"
  }
}

define animation.slow {
  keyframes = { { opacity = 0 } }
  timing {
    duration = 1
    easing = "linear"
    fill = "both"
  }
}

scene start
  Hello there.
  [[open textbox]] [[show guest bunny]] Quietly.
  [[animate guest with slow]] >
end
`;

type Probe = (name: string, ...args: unknown[]) => Promise<any>;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "pointer-changes-in-step-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/styleBendPage.ts")],
    bundle: true,
    define: VM_IN_PAGE,
    format: "iife",
    outfile: join(outDir, "page.js"),
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    logLevel: "silent",
  });
  writeFileSync(join(outDir, "page.html"), `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000"><script src="page.js"></script></body>`);
  css = readFileSync(resolve(__dirname, "../../src/spark-web-player.css"), "utf8");
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  rmSync(outDir, { recursive: true, force: true });
}, 60_000);

async function fadedUnderPointer<T>(story: string, x: number, busy: number, run: (page: Page, probe: Probe, hover: () => Promise<void>) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleBendProbe" in window);
    const probe: Probe = (name, ...args) =>
      page.evaluate(
        ([name, args]) => (window as unknown as { styleBendProbe: Record<string, (...args: unknown[]) => unknown> }).styleBendProbe[name as string]!(...(args as unknown[])),
        [name, args] as const,
      );
    await probe("boot", story, css, PICTURES, undefined, true);
    await page.mouse.move(600, 400);
    await probe("advance", ".guest", ".guest", 300);
    await probe("numberFrames", ".guest", ".guest", busy, ".bar");
    const { left, top, width, height } = await probe("areaOf", 100);
    return await run(page, probe, async () => {
      await page.waitForFunction(
        () => {
          const last = (window as unknown as { styleBendProbe: { numbered(): { opacity: number }[] } }).styleBendProbe.numbered().at(-1);
          return !!last && last.opacity > 0.4 && last.opacity < 0.95;
        },
        undefined,
        { timeout: 20_000 },
      );
      await page.mouse.move(left + width * x, top + height / 2);
    });
  } finally {
    await context.close();
  }
}

const told = (frames: readonly FilmedFrame[]) =>
  frames
    .map(({ number, shown, page }) => `#${number}: screen o=${shown.opacity.toFixed(3)} w=${shown.wide.toFixed(1)} | page o=${page.opacity.toFixed(3)} w=${page.wide.toFixed(1)}`)
    .join("\n");

describe("in Chromium, a fade that is running when the pointer starts a change (I-5000)", () => {
  test.each([
    ["a width transition", NARROWS, WIDTH_SLACK],
    ["an animation of its shape", CLIPS, SNAPPED_CLIP_SLACK],
  ])("shows on screen in step with %s of an element inside it, while the page is busy", async (_, bar, slack) => {
    const film = await fadedUnderPointer(STORY({ bar }), IN_BAR, BUSY, async (page, probe, hover) =>
      filmNumbered(
        page,
        await probe("areaOf", 100),
        async () => {
          const watched = probe("advance", ".guest", ".guest", 1400);
          await hover();
          await watched;
        },
        () => probe("numbered"),
      ),
    );
    const changing = film.filter(({ shown, page }) => shown.opacity > 0.1 && page.wide > SMALL && page.wide < FULL - 1);
    expect(new Set(changing.map(({ number }) => number)).size, told(film)).toBeGreaterThan(4);
    expect(told(changing.filter(({ shown, page }) => Math.abs(shown.opacity - page.opacity) > 0.5 / FADE_STEPS))).toBe("");
    expect(told(changing.filter(({ shown, page }) => Math.abs(shown.wide - page.wide) > slack))).toBe("");
  }, 60_000);

  test.each([
    ["with the page beside a width transition inside it", { bar: NARROWS }, IN_BAR, true],
    ["on its own beside a transform transition inside it", { bar: MOVES }, IN_BAR, false],
    ["on its own beside a width transition outside it", { other: NARROWS }, IN_OTHER, false],
  ])("runs %s", async (_, hovered: { bar?: string; other?: string }, x, ticked) => {
    const seen = await fadedUnderPointer(STORY(hovered), x, 0, async (page, probe, hover) => {
      const watched = probe("advance", ".guest", ".guest", 900);
      await hover();
      const before = await probe("fadesOf", ".guest");
      await page.waitForFunction(
        (selector) => document.querySelector(selector)!.getAnimations().some((animation) => "transitionProperty" in animation && Number(animation.currentTime) > 50),
        hovered.other ? "#game-ui .other" : "#game-ui .bar",
      );
      const after = await probe("fadesOf", ".guest");
      await watched;
      return { fades: before.length, after };
    });
    expect(seen).toEqual({ fades: 1, after: [{ ticked }] });
  }, 60_000);
});
