// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

interface Look {
  width: number;
  color: string;
}

interface Measured {
  before: Look;
  during: { asked: [number, number][]; applied: number; waiting: boolean; look: Look; root: string; overlayTransform: string };
  after: { applied: number; later: [number, number][]; look: Look; root: string; overlayTransform: string; canvas: [number, number] | null };
}

let outDir: string;
let pageUrl: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "measured-beat-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/measuredBeatPage.ts")],
    bundle: true,
    format: "iife",
    outfile: join(outDir, "page.js"),
    logLevel: "silent",
  });
  const page = join(outDir, "page.html");
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`);
  pageUrl = pathToFileURL(page).href;
}, 120_000);

afterAll(() => {
  rmSync(outDir, { recursive: true, force: true });
});

const probe = <T>(page: Page, name: string, flag: boolean | string = false) =>
  page.evaluate(
    ([name, flag]) => (window as unknown as { measuredBeatProbe: Record<string, (flag: boolean | string) => Promise<unknown>> }).measuredBeatProbe[name as string]!(flag),
    [name, flag] as const,
  ) as Promise<T>;

const FIXED: [number, number] = [640, 320];

describe.each(ENGINES)("in %s, a beat draws its picture once at the fixed size before it fires, the page stays as it was while the beat waits, and nothing is drawn again after it fires (#2837, #3670)", (name, engine, need) => {
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    try {
      browser = await engine.launch();
    } catch (error) {
      if (need === "required") throw error;
      console.log(`${name}: not installed here, so its check is skipped`);
      return;
    }
    page = await (await browser.newContext({ viewport: { width: 640, height: 360 }, screen: { width: 640, height: 360 } })).newPage();
    page.on("pageerror", (error) => console.error(`${name}: ${error.message}`));
    await page.goto(pageUrl);
    await page.waitForFunction(() => "measuredBeatProbe" in window);
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  const measuredCase = async (kind: string) => {
    const result = await probe<Measured>(page, kind);
    console.log(`${name}: ${kind} ${JSON.stringify(result)}`);
    return result;
  };

  test("a beat that rewrites a stylesheet keeps the page's old styles while it waits", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("sheetChanged");
    expect(before).toEqual({ width: 100, color: "rgb(0, 0, 255)" });
    expect(during).toEqual({ asked: [FIXED], applied: 0, waiting: true, look: before, root: "", overlayTransform: "" });
    expect(after).toEqual({ applied: 1, later: [], look: { width: 300, color: "rgb(0, 128, 0)" }, root: "", overlayTransform: "", canvas: [300, 50] });
  });

  test("a beat that enables a disabled stylesheet through its attributes keeps the page's old styles while it waits", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("sheetEnabled");
    expect(before).toEqual({ width: 100, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [FIXED], applied: 0, waiting: true, look: before, root: "", overlayTransform: "" });
    expect(after).toEqual({ applied: 1, later: [], look: { width: 300, color: "rgb(0, 128, 0)" }, root: "", overlayTransform: "", canvas: [300, 50] });
  });

  test("a beat that scales #game-ui down keeps #game-ui unscaled while it waits, never mutates root fontSize, and sizes canvas backing to physical pixels", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("uiScaledDown");
    expect(before).toEqual({ width: 100, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [FIXED], applied: 0, waiting: true, look: before, root: "", overlayTransform: "" });
    expect(after.applied).toBe(1);
    expect(after.later).toEqual([]);
    expect(after.root).toBe("");
    expect(after.overlayTransform).toMatch(/^scale\(0\.333333/);
    expect(after.canvas).toEqual([33, 17]);
  });

  test("a stylesheet a beat enables stays enabled for the next beat", async (context) => {
    if (!browser) return context.skip();
    const result = await probe<Measured & { first: [number, number][] }>(page, "sheetEnabledThenShown");
    console.log(`${name}: sheetEnabledThenShown ${JSON.stringify(result)}`);
    expect(result.first).toEqual([FIXED]);
    expect(result.before).toEqual({ width: 300, color: "rgb(0, 128, 0)" });
    expect(result.during).toEqual({ asked: [FIXED], applied: 0, waiting: true, look: result.before, root: "", overlayTransform: "" });
    expect(result.after).toEqual({ applied: 1, later: [], look: result.before, root: "", overlayTransform: "", canvas: [300, 50] });
  });

  test("a beat that scales #game-ui up keeps #game-ui unscaled while it waits, never mutates root fontSize, and sizes canvas backing to physical pixels", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("uiScaledUp");
    expect(before).toEqual({ width: 100, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [FIXED], applied: 0, waiting: true, look: before, root: "", overlayTransform: "" });
    expect(after.applied).toBe(1);
    expect(after.later).toEqual([]);
    expect(after.root).toBe("");
    expect(after.overlayTransform).toBe("scale(2)");
    expect(after.canvas).toEqual([200, 100]);
  });

  test("drawing a beat's pictures ahead of it leaves structural selectors on the shown stage as they were", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("structuralPlace");
    expect(before).toEqual({ width: 300, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [FIXED], applied: 0, waiting: true, look: before, root: "", overlayTransform: "" });
    expect(after).toEqual({ applied: 1, later: [], look: before, root: "", overlayTransform: "", canvas: [300, 50] });
  });

  test("a handler the beat writes runs only once the beat fires", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("beatHandlers");
    expect(before).toEqual({ width: 100, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [FIXED], applied: 0, waiting: true, look: before, root: "", overlayTransform: "" });
    expect(after).toEqual({ applied: 1, later: [], look: { width: 100, color: "rgb(0, 128, 0)" }, root: "", overlayTransform: "", canvas: [100, 50] });
  });

  test("a selector on an ancestor of the overlay that sees what the beat makes does not restyle the shown stage while the beat waits", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("ancestorSelector");
    expect(before).toEqual({ width: 100, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [FIXED], applied: 0, waiting: true, look: before, root: "", overlayTransform: "" });
    expect(after).toEqual({ applied: 1, later: [], look: { width: 300, color: "rgb(0, 128, 0)" }, root: "", overlayTransform: "", canvas: [300, 50] });
  });

  test("a stage under a scaled ancestor draws its picture once, and not again after the beat fires", async (context) => {
    if (!browser) return context.skip();
    const { during, after } = await measuredCase("scaledAncestor");
    expect(during.asked).toEqual([FIXED]);
    expect(during.applied).toBe(0);
    expect(during.waiting).toBe(true);
    expect(after.applied).toBe(1);
    expect(after.later).toEqual([]);
    expect(after.canvas).toEqual([200, 100]);
  });

  test("a beat that removes the stylesheet sizing a shown picture fires without drawing it again, and shows it at the size the removal leaves", async (context) => {
    if (!browser) return context.skip();
    const result = await probe<Measured & { first: [number, number] }>(page, "sheetRemoved");
    console.log(`${name}: sheetRemoved ${JSON.stringify(result)}`);
    expect(result.first).toEqual(FIXED);
    expect(result.during.asked).toEqual([]);
    expect(result.after).toEqual({ applied: 1, later: [], look: { width: 100, color: "rgb(255, 0, 0)" }, root: "", overlayTransform: "", canvas: [100, 50] });
  });

  test("while a beat that restyles an element waits for its picture, the page looks exactly as it did before the beat, though that element is styled visible", async (context) => {
    if (!browser) return context.skip();
    const scroll = await probe<{ width: number; height: number }>(page, "holdStyleChange");
    const before = await page.screenshot();
    const state = await probe<{ applied: number; waiting: boolean; scroll: { width: number; height: number } }>(page, "startStyleChange");
    const during = await page.screenshot();
    await probe(page, "endStyleChange");
    expect(state).toEqual({ applied: 0, waiting: true, scroll });
    expect(during.equals(before)).toBe(true);
  });

  test.for(["literal", "variable"])("a picture whose element runs a CSS animation of the stage's stylesheets is drawn once at the fixed size (%s)", async (kind, context) => {
    if (!browser) return context.skip();
    const result = await probe<{ asked: [number, number][]; applied: number; waiting: boolean }>(page, "styledAnimation", kind);
    console.log(`${name}: animation ${kind} ${JSON.stringify(result)}`);
    expect(result.asked).toEqual([FIXED]);
    expect(result.applied).toBe(0);
    expect(result.waiting).toBe(true);
  });
});
