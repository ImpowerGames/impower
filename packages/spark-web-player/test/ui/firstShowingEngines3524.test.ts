// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, firefox, webkit, type BrowserType, type Page } from "playwright";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const ENGINES: [string, BrowserType, "required" | "when installed"][] = [
  ["chromium", chromium, "required"],
  ["webkit", webkit, "when installed"],
  ["firefox", firefox, "when installed"],
];

let outDir: string;
let pageUrl: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "first-showing-engines-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/firstShowingPage.ts")],
    bundle: true,
    format: "iife",
    outfile: join(outDir, "page.js"),
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    logLevel: "silent",
  });
  const page = join(outDir, "page.html");
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><body><script src="page.js"></script></body>`);
  pageUrl = pathToFileURL(page).href;
}, 120_000);

afterAll(() => {
  rmSync(outDir, { recursive: true, force: true });
});

describe("drawing an SVG file or a pose parses it once (#3489)", () => {
  test.for(ENGINES)("in %s", { timeout: 60_000 }, async ([, engine, need], context) => {
    const browser = await engine.launch().catch((error: unknown) => {
      if (need === "required") throw error;
      return undefined;
    });
    if (!browser) return context.skip();
    try {
      const page = await browser.newPage();
      await page.goto(pageUrl);
      expect(await page.evaluate(() => (window as unknown as { parsesPerRaster(): Promise<number> }).parsesPerRaster())).toBe(1);
    } finally {
      await browser.close();
    }
  });
});

describe("what a look no longer shown leaves behind (#3524)", () => {
  const inChromium = async <T>(run: (page: Page) => Promise<T>) => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(pageUrl);
      return await run(page);
    } finally {
      await browser.close();
    }
  };

  test("a drawing is released when its last user lets it go, and is drawn again when it is asked for again", { timeout: 60_000 }, async () => {
    const after = await inChromium((page) => page.evaluate(() => (window as unknown as { drawTwice(): Promise<unknown> }).drawTwice()));
    expect(after).toEqual([
      { drawn: 1, released: 1 },
      { drawn: 2, released: 2 },
    ]);
  });

  test("an artifact asked for early is called off once nobody wants it, and not before", { timeout: 60_000 }, async () => {
    const aborted = await inChromium((page) => page.evaluate(() => (window as unknown as { callsOff(): Promise<unknown> }).callsOff()));
    expect(aborted).toEqual([false, false, true]);
  });

  test("artifacts no look uses are kept to 8 MB, the one used longest ago dropped first", { timeout: 60_000 }, async () => {
    const asked = await inChromium((page) =>
      page.evaluate(() => (window as unknown as { artifactsAskedFor(keys: string[], megabytes: number): Promise<string[]> }).artifactsAskedFor(["a", "b", "c", "c", "b", "a"], 3)),
    );
    expect(asked).toEqual(["a", "b", "c", "a"]);
  });
});

describe("an idle shadow outline is there on the first frame it is shown again (#3524)", () => {
  test("in chromium, after a garbage collection", { timeout: 60_000 }, async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(pageUrl);
      const drawn = await page.evaluate(() => (window as unknown as { drawOutline(): Promise<string | undefined> }).drawOutline());
      expect(drawn).toBeTruthy();
      const session = await page.context().newCDPSession(page);
      for (let i = 0; i < 3; i++) {
        await page.waitForTimeout(300);
        await session.send("HeapProfiler.collectGarbage");
      }
      await session.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
      await page.waitForTimeout(300);
      const frames: Buffer[] = [];
      session.on("Page.screencastFrame", (event) => {
        frames.push(Buffer.from(event.data, "base64"));
        void session.send("Page.screencastFrameAck", { sessionId: event.sessionId });
      });
      expect(await page.evaluate(() => (window as unknown as { showOutline(): Promise<string | undefined> }).showOutline())).toBe(drawn);
      await page.waitForTimeout(500);
      expect(frames.length).toBeGreaterThan(0);
      const first = await sharp(frames[0]).extract({ left: 100, top: 100, width: 100, height: 100 }).removeAlpha().raw().toBuffer();
      expect([...first.subarray(0, 3)]).toEqual([0x1b, 0x2a, 0x6b]);
    } finally {
      await browser.close();
    }
  });
});
