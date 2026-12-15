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
  during: { asked: [number, number][]; applied: number; waiting: boolean; look: Look; root: string };
  after: { applied: number; later: [number, number][]; look: Look; root: string };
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

describe.each(ENGINES)("in %s, the player measures a beat on a copy of the stage in a frame of its own, styled as the stage, before the beat fires (#2837)", (name, engine, need) => {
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
    page = await (await browser.newContext({ viewport: { width: 640, height: 360 } })).newPage();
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

  test("a beat that rewrites a stylesheet is measured before it fires, and the shown stage keeps its old styles while it waits", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("sheetChanged");
    expect(before).toEqual({ width: 100, color: "rgb(0, 0, 255)" });
    expect(during).toEqual({ asked: [[300, 50]], applied: 0, waiting: true, look: before, root: "" });
    expect(after).toEqual({ applied: 1, later: [], look: { width: 300, color: "rgb(0, 128, 0)" }, root: "" });
  });

  test("a beat that enables a disabled stylesheet through its attributes is measured before it fires, and the shown stage keeps its old styles while it waits", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("sheetEnabled");
    expect(before).toEqual({ width: 100, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [[300, 50]], applied: 0, waiting: true, look: before, root: "" });
    expect(after).toEqual({ applied: 1, later: [], look: { width: 300, color: "rgb(0, 128, 0)" }, root: "" });
  });

  test("a beat that changes the root text size is measured at the new size before it fires, and the page keeps its root text size while it waits", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("rootTextSized");
    expect(before).toEqual({ width: 160, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [[200, 50]], applied: 0, waiting: true, look: before, root: "" });
    expect(after).toEqual({ applied: 1, later: [], look: { width: 200, color: "rgb(255, 0, 0)" }, root: "20px" });
  });

  test("a stylesheet a beat enables stays enabled for the next beat's measurement (round 3, undirected finding 1)", async (context) => {
    if (!browser) return context.skip();
    const result = await probe<Measured & { first: [number, number][] }>(page, "sheetEnabledThenShown");
    console.log(`${name}: sheetEnabledThenShown ${JSON.stringify(result)}`);
    expect(result.first).toEqual([[300, 50]]);
    expect(result.before).toEqual({ width: 300, color: "rgb(0, 128, 0)" });
    expect(result.during).toEqual({ asked: [[300, 50]], applied: 0, waiting: true, look: result.before, root: "" });
    expect(result.after).toEqual({ applied: 1, later: [], look: result.before, root: "" });
  });

  test("a rewritten overlay stylesheet keeps its place in the cascade below a later page stylesheet (round 3, undirected finding 2)", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("cascadeOrder");
    expect(before).toEqual({ width: 300, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [[300, 50]], applied: 0, waiting: true, look: before, root: "" });
    expect(after).toEqual({ applied: 1, later: [], look: before, root: "" });
  });

  test("a beat that changes the root text size reaches sizes the player inherits in em (round 3, undirected finding 3)", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("rootEmSized");
    expect(before).toEqual({ width: 160, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [[200, 50]], applied: 0, waiting: true, look: before, root: "" });
    expect(after).toEqual({ applied: 1, later: [], look: { width: 200, color: "rgb(255, 0, 0)" }, root: "20px" });
  });

  test("making the measuring frame leaves structural selectors on the shown stage as they were (round 4, finding 1)", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("structuralPlace");
    expect(before).toEqual({ width: 300, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [[300, 50]], applied: 0, waiting: true, look: before, root: "" });
    expect(after).toEqual({ applied: 1, later: [], look: before, root: "" });
  });

  test("a page stylesheet built through the CSSOM styles the copy as it styles the stage (round 4, finding 2)", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("cssomSheet");
    expect(before).toEqual({ width: 300, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [[300, 50]], applied: 0, waiting: true, look: before, root: "" });
    expect(after).toEqual({ applied: 1, later: [], look: before, root: "" });
  });

  test("an ancestor whose style depends on its other children styles the copy as it styles the stage (round 4, finding 3)", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("ancestorChildren");
    expect(before).toEqual({ width: 300, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [[300, 50]], applied: 0, waiting: true, look: before, root: "" });
    expect(after).toEqual({ applied: 1, later: [], look: before, root: "" });
  });

  test("content copied into the measuring frame runs no handlers and takes no focus, so the shown stage is unchanged while the beat waits (round 5, finding 1)", async (context) => {
    if (!browser) return context.skip();
    const result = await probe<Measured & { focused: boolean }>(page, "hostHandlers");
    console.log(`${name}: hostHandlers ${JSON.stringify(result)}`);
    expect(result.before).toEqual({ width: 100, color: "rgb(255, 0, 0)" });
    expect(result.during).toEqual({ asked: [[100, 50]], applied: 0, waiting: true, look: result.before, root: "" });
    expect(result.after).toEqual({ applied: 1, later: [], look: result.before, root: "" });
    expect(result.focused).toBe(true);
  });

  test("a handler the beat writes runs only on the shown stage once the beat fires, never on its copy while it waits (round 5, finding 1)", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("beatHandlers");
    expect(before).toEqual({ width: 100, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [[100, 50]], applied: 0, waiting: true, look: before, root: "" });
    expect(after).toEqual({ applied: 1, later: [], look: { width: 100, color: "rgb(0, 128, 0)" }, root: "" });
  });

  test("a selector on an ancestor of the overlay that sees what the beat makes is measured on the copy, and does not restyle the shown stage while the beat waits (round 3, finding 1)", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("ancestorSelector");
    expect(before).toEqual({ width: 100, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [[300, 50]], applied: 0, waiting: true, look: before, root: "" });
    expect(after).toEqual({ applied: 1, later: [], look: { width: 300, color: "rgb(0, 128, 0)" }, root: "" });
  });

  test("a selector on the overlay's place among its siblings matches the copy as it matches the stage, so the picture is drawn once at its shown size (round 3, finding 3)", async (context) => {
    if (!browser) return context.skip();
    const { before, during, after } = await measuredCase("siblingPosition");
    expect(before).toEqual({ width: 300, color: "rgb(255, 0, 0)" });
    expect(during).toEqual({ asked: [[300, 50]], applied: 0, waiting: true, look: before, root: "" });
    expect(after).toEqual({ applied: 1, later: [], look: before, root: "" });
  });

  test("a stage under a scaled ancestor is measured at the scale it is shown at, so its picture is not drawn again after the beat fires", async (context) => {
    if (!browser) return context.skip();
    const { during, after } = await measuredCase("scaledAncestor");
    expect(during.asked).toHaveLength(1);
    expect(during.applied).toBe(0);
    expect(during.waiting).toBe(true);
    expect(after.applied).toBe(1);
    expect(after.later).toEqual([]);
  });

  test("a beat that removes the stylesheet sizing a shown picture draws it at the size the removal leaves before the beat fires", async (context) => {
    if (!browser) return context.skip();
    const result = await probe<Measured & { first: [number, number] }>(page, "sheetRemoved");
    console.log(`${name}: sheetRemoved ${JSON.stringify(result)}`);
    expect(result.first).toEqual([300, 50]);
    expect(result.during).toEqual({ asked: [[100, 50]], applied: 0, waiting: true, look: { width: 300, color: "rgb(255, 0, 0)" }, root: "" });
    expect(result.after).toEqual({ applied: 1, later: [], look: { width: 100, color: "rgb(255, 0, 0)" }, root: "" });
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

  test.for(["literal", "variable"])("a picture whose element runs a CSS animation of the stage's stylesheets is drawn at the scale its keyframes reach (%s)", async (kind, context) => {
    if (!browser) return context.skip();
    const result = await probe<{ asked: [number, number][]; applied: number; waiting: boolean }>(page, "styledAnimation", kind);
    console.log(`${name}: animation ${kind} ${JSON.stringify(result)}`);
    expect(result.asked).toEqual([[200, 100]]);
    expect(result.applied).toBe(0);
    expect(result.waiting).toBe(true);
  });

});
