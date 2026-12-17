// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type CDPSession, type Page } from "playwright";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const TRIALS = 4;

let outDir: string;
let pageUrl: string;
let browser: Browser;
let page: Page;
let cdp: CDPSession;
let frameTime = 0;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "outline-mask-frame-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/outlineMaskFramePage.ts")],
    bundle: true,
    format: "iife",
    outfile: join(outDir, "page.js"),
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    logLevel: "silent",
  });
  const file = join(outDir, "page.html");
  writeFileSync(file, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000"><script src="page.js"></script></body>`);
  pageUrl = pathToFileURL(file).href;
  browser = await chromium.launch({ args: ["--enable-begin-frame-control", "--run-all-compositor-stages-before-draw", "--js-flags=--expose-gc"] });
  const context = await browser.newContext({ viewport: { width: 200, height: 200 } });
  const opener = await context.newPage();
  const root = await browser.newBrowserCDPSession();
  const { targetInfos } = await root.send("Target.getTargets");
  const browserContextId = targetInfos.find((info) => info.type === "page")?.browserContextId;
  [page] = await Promise.all([context.waitForEvent("page"), root.send("Target.createTarget", { url: "about:blank", browserContextId, enableBeginFrameControl: true })]);
  await opener.close();
  cdp = await context.newCDPSession(page);
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto(pageUrl);
  await page.waitForFunction(() => "outlineMask" in window);
  frameTime = Date.now();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  rmSync(outDir, { recursive: true, force: true });
});

async function frame() {
  frameTime += 1000 / 60;
  const result = await cdp.send("HeadlessExperimental.beginFrame", { frameTimeTicks: frameTime, interval: 1000 / 60, screenshot: { format: "png" } });
  if (!result.screenshotData) return undefined;
  const { data } = await sharp(Buffer.from(result.screenshotData, "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { red: data[0]!, green: data[1]!, blue: data[2]! };
}

type Harness = { outlineMask: { encode(trial: number): Promise<boolean>; paint(): void; clear(): void } };

describe("an outline the morph playback holds paints its mask in the first frame after the mask takes its URL (#3652)", () => {
  test("even after garbage collection runs between encoding and painting", { timeout: 60_000 }, async () => {
    const firstFrames: (number | undefined)[] = [];
    for (let trial = 0; trial < TRIALS; trial++) {
      expect(await page.evaluate((index) => (window as unknown as Harness).outlineMask.encode(index), trial)).toBe(true);
      await page.evaluate(() => {
        const collect = (globalThis as unknown as { gc: () => void }).gc;
        collect();
        collect();
      });
      for (let i = 0; i < 3; i++) await frame();
      await page.evaluate(() => (window as unknown as Harness).outlineMask.paint());
      let painted: number | undefined;
      for (let index = 0; index < 10 && painted === undefined; index++) {
        const pixel = await frame();
        if (pixel && pixel.red > 200 && pixel.green > 150 && pixel.blue < 90) painted = index;
      }
      firstFrames.push(painted);
      await page.evaluate(() => (window as unknown as Harness).outlineMask.clear());
      for (let i = 0; i < 3; i++) await frame();
    }
    expect(firstFrames).toEqual(Array.from({ length: TRIALS }, () => 0));
  });
});
