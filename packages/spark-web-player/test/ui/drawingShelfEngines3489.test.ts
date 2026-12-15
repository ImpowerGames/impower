// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, firefox, webkit, type BrowserType } from "playwright";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const ENGINES: [string, BrowserType, "required" | "when installed"][] = [
  ["chromium", chromium, "required"],
  ["webkit", webkit, "when installed"],
  ["firefox", firefox, "when installed"],
];

interface RoundTrip {
  parses: number;
  packs: boolean;
  painted?: boolean;
  once?: number;
  twice?: number;
}

const LEVELS: Record<string, number> = { chromium: 0, webkit: 2, firefox: 2 };

let outDir: string;
let pageUrl: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "drawing-shelf-engines-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/drawingShelfPage.ts")],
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

describe("a drawing kept on the shelf comes back as it was drawn (#3489)", () => {
  test.for(ENGINES)("in %s, a drawing parses its file once, and packing and opening it keeps its pixels, also when an opened drawing is packed again", { timeout: 60_000 }, async ([name, engine, need], context) => {
    const browser = await engine.launch().catch((error: unknown) => {
      if (need === "required") throw error;
      return undefined;
    });
    if (!browser) return context.skip();
    try {
      const page = await browser.newPage();
      await page.goto(pageUrl);
      const result = await page.evaluate(() => (window as unknown as { roundTrip(): Promise<RoundTrip> }).roundTrip());
      console.log(`${name}: ${JSON.stringify(result)}`);
      expect(result.parses).toBe(1);
      if (need === "required") expect(result.packs).toBe(true);
      if (result.packs) {
        expect(result.painted).toBe(true);
        expect(result.once).toBeLessThanOrEqual(LEVELS[name]!);
        expect(result.twice).toBeLessThanOrEqual(LEVELS[name]!);
      }
    } finally {
      await browser.close();
    }
  });
});

describe("a shadow outline kept after its last layer let it go is there on the first frame it is shown again (#3489)", () => {
  test("in chromium, after a garbage collection", { timeout: 60_000 }, async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(pageUrl);
      expect(await page.evaluate(() => (window as unknown as { keepOutline(): Promise<boolean> }).keepOutline())).toBe(true);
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
      await page.evaluate(() => (window as unknown as { showOutline(): Promise<void> }).showOutline());
      await page.waitForTimeout(500);
      expect(frames.length).toBeGreaterThan(0);
      const first = await sharp(frames[0]).extract({ left: 100, top: 100, width: 100, height: 100 }).removeAlpha().raw().toBuffer();
      expect([...first.subarray(0, 3)]).toEqual([0x1b, 0x2a, 0x6b]);
    } finally {
      await browser.close();
    }
  });
});
