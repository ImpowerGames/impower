// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, firefox, webkit, type Browser, type BrowserType, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const ENGINES: [string, BrowserType, "required" | "when installed"][] = [
  ["chromium", chromium, "required"],
  ["webkit", webkit, "when installed"],
  ["firefox", firefox, "when installed"],
];

interface Measured {
  mismatch: number;
  width: number;
  height: number;
  unsettled: number;
  opacity: number;
  reflowed: number;
  twinMedia: [string | null, number];
  inherited: [string, string];
  worded: [number, number];
  rem: number;
  positioned: [number, number];
  ancestor: [number, number];
  ownSheet: [number, number];
  rootSize: [number, number];
  upgraded: number;
  realWidth: number;
  animations: number;
  kept: number;
  restarted: number;
  transitions: number;
  focused: boolean;
  scroll: [number, number];
  media: string[];
  mutations: number;
  unchanged: boolean;
  left: number;
}

const FONT = readFileSync(resolve(__dirname, "../../../../impower-app/public/fonts/courier-prime-bold.ttf")).toString("base64");

let outDir: string;
let pageUrl: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "replica-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/replicaPage.ts")],
    bundle: true,
    format: "iife",
    outfile: join(outDir, "page.js"),
    logLevel: "silent",
  });
  const page = join(outDir, "page.html");
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`);
  writeFileSync(join(outDir, "wide.css"), ".card { width: 300px; height: 10px; }");
  writeFileSync(join(outDir, "wider.css"), ".card { width: 400px; height: 10px; }");
  pageUrl = pathToFileURL(page).href;
}, 120_000);

afterAll(() => {
  rmSync(outDir, { recursive: true, force: true });
});

const measure = (page: Page) =>
  page.evaluate((font) => (window as unknown as { replicaProbe: { measure(font: string): Promise<Measured> } }).replicaProbe.measure(font), FONT);

describe.each(ENGINES)("in %s, a beat is measured on a replica of the stage in a frame of its own, which leaves the shown stage untouched (#2837)", (name, engine, need) => {
  let browser: Browser | undefined;
  let page: Page;
  let result: Measured;

  beforeAll(async () => {
    try {
      browser = await engine.launch();
    } catch (error) {
      if (need === "required") throw error;
      console.log(`${name}: not installed here, so its check is skipped`);
      return;
    }
    page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    page.on("pageerror", (error) => console.error(`${name}: ${error.message}`));
    await page.goto(pageUrl);
    await page.waitForFunction(() => "replicaProbe" in window);
    result = await measure(page);
    console.log(`${name}: ${JSON.stringify(result)}`);
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  test("the replica lays out exactly as the stage, at its place on the page under a scaled ancestor, and a removal, a selector that sees it and a text reflow measured there come out as applied", (context) => {
    if (!browser) return context.skip();
    expect(result.mismatch).toBeLessThan(0.01);
    expect(result.width).toBe(400);
    expect(result.height).toBe(30);
    expect(result.opacity).toBe(1);
    expect(result.reflowed).toBeGreaterThan(0);
    expect(result.twinMedia[0]).toBeNull();
    expect([0, 3]).toContain(result.twinMedia[1]);
    expect(result.realWidth).toBe(300);
  });

  test("the replica inherits the stage's values, uses the page's fonts, the root text size and its own stylesheets, and does not start the player element again", (context) => {
    if (!browser) return context.skip();
    expect(result.inherited).toEqual(["rgb(1, 2, 3)", "1px"]);
    expect(result.worded[0]).toBe(result.worded[1]);
    expect(result.rem).toBe(60);
    expect(result.upgraded).toBe(0);
  });

  test("selectors that relate the overlay to its ancestors and siblings match the replica as they match the stage, and never reach the stage", (context) => {
    if (!browser) return context.skip();
    expect(result.positioned).toEqual([150, 150]);
    expect(result.ancestor).toEqual([40, 10]);
    expect(result.ownSheet).toEqual([300, 150]);
    expect(result.rootSize).toEqual([120, 60]);
  });

  test("a stylesheet link the beat swaps holds the frame unsettled until it loads, and the copy then uses it (round 4, finding 4)", async (context) => {
    if (!browser) return context.skip();
    const swap = await page.evaluate(() => (window as unknown as { replicaProbe: { linkSwap(): Promise<{ settledAfterSwap: boolean; settledLater: boolean; copied: number; live: number }> } }).replicaProbe.linkSwap());
    console.log(`${name}: link swap ${JSON.stringify(swap)}`);
    expect(swap).toEqual({ settledAfterSwap: false, settledLater: true, copied: 400, live: 300 });
  });

  test("the stage's animations, transitions, focus, scroll position, media and markup are left as they were, and the replica leaves the frame when disposed", (context) => {
    if (!browser) return context.skip();
    expect(result.animations).toBeGreaterThanOrEqual(4);
    expect(result.transitions).toBeGreaterThanOrEqual(1);
    expect(result.kept).toBe(result.animations);
    expect(result.restarted).toBe(0);
    expect(result.focused).toBe(true);
    expect(result.scroll[0]).toBeGreaterThan(0);
    expect(result.scroll[1]).toBe(result.scroll[0]);
    expect(result.media).toEqual([]);
    expect(result.mutations).toBe(0);
    expect(result.unchanged).toBe(true);
    expect(result.left).toBe(0);
  });
});
