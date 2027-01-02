// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { VM_IN_PAGE } from "./harness/vmInPage";

interface StyleRanks {
  boot(source: string, css: string, width: number, height: number): Promise<void>;
  run(frames: number): Promise<void>;
}

interface CutsceneReplay {
  stillAfterFadedReplay(source: string, css: string, line: number): Promise<Record<string, unknown>>;
}

declare const window: { styleRanks: StyleRanks; cutsceneReplay: CutsceneReplay };

const VIEWPORTS = { desktop: { width: 1000, height: 600 }, phone: { width: 390, height: 780 } } as const;

const story = (before = "", using = "") => `define video.intro {
  src = "intro.webm"
}
${before}
scene start
  [[play intro${using}]]
  After.
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "cutscene-layout-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/styleRanksPage.ts"), resolve(__dirname, "harness/cutsceneReplayPage.ts")],
    bundle: true,
    define: VM_IN_PAGE,
    format: "iife",
    outdir: outDir,
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    logLevel: "silent",
  });
  for (const name of ["styleRanksPage", "cutsceneReplayPage"]) {
    writeFileSync(
      join(outDir, `${name}.html`),
      `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="${name}.js"></script></body>`,
    );
  }
  css = readFileSync(resolve(__dirname, "../../src/spark-web-player.css"), "utf8");
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  if (outDir) {
    rmSync(outDir, { recursive: true, force: true });
  }
});

async function playing(source: string, { width, height }: { width: number; height: number }, check: (page: Page) => Promise<void>) {
  const page = await browser.newPage({ viewport: { width, height } });
  try {
    await page.goto(pathToFileURL(join(outDir, "styleRanksPage.html")).href);
    await page.evaluate(
      async ([text, sheet, w, h]) => {
        await window.styleRanks.boot(text, sheet, w, h);
        await window.styleRanks.run(6);
      },
      [source, css, width, height] as const,
    );
    await page.waitForSelector("#game-ui .cutscene video", { state: "attached" });
    await check(page);
  } finally {
    await page.close();
  }
}

const styleOf = (page: Page, selector: string, names: string[]): Promise<Record<string, string>> =>
  page.evaluate(
    ([at, read]) => {
      const style = getComputedStyle(document.querySelector(`#game-ui ${at}`)!);
      return Object.fromEntries(read.map((name) => [name, style.getPropertyValue(name)]));
    },
    [selector, names] as const,
  );

const boxOf = async (page: Page, selector: string) => {
  const { x, y, width, height } = (await page.locator(`#game-ui ${selector}`).first().boundingBox())!;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
};

const topAt = (page: Page, x: number, y: number): Promise<string[]> =>
  page.evaluate(
    ([left, top]) => {
      const names: string[] = [];
      for (let at = document.elementFromPoint(left, top); at && at.id !== "game-ui"; at = at.parentElement) {
        names.push(...at.classList);
      }
      return names;
    },
    [x, y] as const,
  );

describe("the built-in `layout cutscene`, rendered (I-5001)", () => {
  test.each(Object.entries(VIEWPORTS))("at %s size is black behind a video that fits whole in the game, above every layout and the loading screen", async (_size, viewport) => {
    await playing(story(), viewport, async (page) => {
      expect(await styleOf(page, ".cutscene", ["background-color", "visibility", "pointer-events", "z-index"])).toEqual({
        "background-color": "rgb(0, 0, 0)",
        visibility: "visible",
        "pointer-events": "auto",
        "z-index": "2000",
      });
      const game = await boxOf(page, ".cutscene");
      expect(game).toEqual({ x: 0, y: 0, ...viewport });
      expect(await boxOf(page, ".cutscene video")).toEqual(game);
      expect(await styleOf(page, ".cutscene video", ["object-fit", "visibility"])).toEqual({ "object-fit": "contain", visibility: "visible" });
      expect(await topAt(page, viewport.width / 2, viewport.height - 20)).toContain("cutscene");
      const order = await page.evaluate(() => {
        const loading = document.createElement("div");
        loading.className = "loading";
        document.querySelector("#game-ui .cutscene")!.parentElement!.append(loading);
        return Number(getComputedStyle(loading).zIndex);
      });
      expect(order).toBeLessThan(2000);
    });
  }, 120_000);

  test("takes an author's colour behind the video, and fills the screen with `object_fit`", async () => {
    const look = 'override style.cutscene {\n  background_color = "white"\n  (> image) {\n    object_fit = "cover"\n  }\n}\n';
    await playing(story(look), VIEWPORTS.desktop, async (page) => {
      expect(await styleOf(page, ".cutscene", ["background-color"])).toEqual({ "background-color": "rgb(255, 255, 255)" });
      expect(await styleOf(page, ".cutscene video", ["object-fit"])).toEqual({ "object-fit": "cover" });
      expect(await boxOf(page, ".cutscene video")).toEqual({ x: 0, y: 0, ...VIEWPORTS.desktop });
    });
  }, 120_000);

  test.each([
    ["written in the style", "", "image.framed"],
    ["read from a variable", "store pic: any = image.framed\n", "pic"],
  ])("shows an author's picture behind the video and in an element, %s", async (_what, stores, picture) => {
    const look = `define image.framed {
  src = "framed.png"
}
${stores}replace layout cutscene {
  image
  emblem { image }
}
override style.cutscene {
  background_image = ${picture}
  (> emblem) {
    image = ${picture}
  }
}
`;
    await playing(story(look), VIEWPORTS.desktop, async (page) => {
      expect(await styleOf(page, ".cutscene", ["background-color", "z-index"])).toEqual({ "background-color": "rgb(0, 0, 0)", "z-index": "2000" });
      expect((await styleOf(page, ".cutscene", ["background-image"]))["background-image"]).toContain("framed.png");
      expect((await styleOf(page, ".cutscene > .emblem", ["--image"]))["--image"]).toBe('"framed"');
      expect(await boxOf(page, ".cutscene video")).toEqual({ x: 0, y: 0, ...VIEWPORTS.desktop });
    });
  }, 120_000);

  test("goes back to an author's opacity once it has faded in", async () => {
    const look = "override style.cutscene {\n  opacity = 0.5\n}\n";
    await playing(story(look, " using fade"), VIEWPORTS.desktop, async (page) => {
      await expect.poll(() => styleOf(page, ".cutscene", ["opacity"]), { timeout: 20_000 }).toEqual({ opacity: "0.5" });
      expect(await page.evaluate(() => document.querySelector("#game-ui .cutscene")!.getAnimations().length)).toBe(0);
    });
  }, 120_000);

  test("is in full view for a still that waited while a replay faded out in the same layout", async () => {
    const page = await browser.newPage({ viewport: VIEWPORTS.desktop });
    try {
      await page.goto(pathToFileURL(join(outDir, "cutsceneReplayPage.html")).href);
      const source = story("", " using fade");
      const line = source.split("\n").findIndex((text) => text.includes("[[play"));
      const shown = await page.evaluate(
        ([text, sheet, at]) => window.cutsceneReplay.stillAfterFadedReplay(text, sheet, at),
        [source, css, line] as const,
      );
      expect(shown).toEqual({ sameRoot: true, lowest: 0, opacity: 1, visibility: "visible", animations: 0 });
    } finally {
      await page.close();
    }
  }, 120_000);

  test("shows an author's text over the video, in white", async () => {
    const layout = 'replace layout cutscene {\n  image\n  text "Click to skip"\n}\n';
    await playing(story(layout), VIEWPORTS.desktop, async (page) => {
      expect(await page.locator(".cutscene > .text").count()).toBe(1);
      const hint = await boxOf(page, ".cutscene > .text");
      expect(hint.width).toBeGreaterThan(0);
      expect(hint.height).toBeGreaterThan(0);
      const over = await page.evaluate(
        ([x, y]) => {
          const text = document.querySelector<HTMLElement>("#game-ui .cutscene > .text")!;
          text.style.pointerEvents = "auto";
          return text.contains(document.elementFromPoint(x, y));
        },
        [hint.x + hint.width / 2, hint.y + hint.height / 2] as const,
      );
      expect(over).toBe(true);
      expect(await styleOf(page, ".cutscene > .text", ["color"])).toEqual({ color: "rgb(255, 255, 255)" });
      expect(await boxOf(page, ".cutscene video")).toEqual({ x: 0, y: 0, ...VIEWPORTS.desktop });
    });
  }, 120_000);
});
