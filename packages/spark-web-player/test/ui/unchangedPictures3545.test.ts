// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { VM_IN_PAGE } from "./harness/vmInPage";

interface Result {
  writes: number;
  animations: number;
  kept: boolean;
  shown: { box: [number, number]; text: string; drawn: boolean }[];
  asked: [number, number][];
  late: number;
}

let outDir: string;
let browser: Browser;
let page: Page;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "unchanged-pictures-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/unchangedPicturePage.ts")],
    bundle: true,
    define: VM_IN_PAGE,
    format: "iife",
    outfile: join(outDir, "page.js"),
    loader: { ".sd": "text", ".svg": "text" },
    logLevel: "silent",
  });
  writeFileSync(join(outDir, "page.html"), `<!doctype html><meta charset="utf-8"><body><script src="page.js"></script></body>`);
  browser = await chromium.launch();
  page = await (await browser.newContext({ viewport: { width: 640, height: 360 } })).newPage();
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto(pathToFileURL(join(outDir, "page.html")).href);
  await page.waitForFunction(() => "unchangedPictures" in window);
}, 240_000);

afterAll(async () => {
  await browser?.close();
  rmSync(outDir, { recursive: true, force: true });
});

const run = <T = Result>(name: string, arg: unknown) =>
  page.evaluate(([name, arg]) => (window as unknown as { unchangedPictures: Record<string, (arg: unknown) => Promise<unknown>> }).unchangedPictures[name as string]!(arg), [name, arg] as const) as Promise<T>;

describe("a text edit under a standing picture does no work for the picture (#3545)", () => {
  test.each(["portrait", "backdrop"])("text edits under a standing %s write no picture and read none of its animations", async (placed) => {
    const result = await run("textEdits", { placed });
    expect(result).toMatchObject({ writes: 0, animations: 0, kept: true, asked: [], late: 0 });
    expect(result.shown.map(({ text }) => text.replace(/\s/g, ""))).toEqual(["one", "onetwo", "onetwo", "one"]);
    expect(result.shown.every(({ drawn }) => drawn)).toBe(true);
  }, 60_000);

  test.each([
    ["behind", "bubble"],
    ["below", "after"],
  ])("a picture laid out %s the text is shown drawn at the box each text gives it without being drawn again (I-3670)", async (_, placed) => {
    const result = await run("textEdits", { placed });
    expect(result).toMatchObject({ late: 0, kept: true, asked: [] });
    expect(result.shown.every(({ drawn }) => drawn)).toBe(true);
    if (placed === "bubble") {
      expect(result.shown.map(({ box }) => box[1])).toEqual([24, 24, 48, 24]);
    }
  }, 60_000);

  test.each([
    ["names :has()", ".rig:has(.text) .portrait { width: 160px; }"],
    ["follows an empty element", ".text:empty + .portrait { width: 160px; }"],
    ["follows an empty element from a nested rule", ".text:empty { & + .portrait { width: 160px; } }"],
    ["matches the text attribute, with spaces", ".rig:is([ text = 'one' ], .rig) .portrait { width: 160px; }"],
    ["anchors to the text box", ".box { anchor-name: --box; }"],
    ["anchors to an element inside the text box", ".words { anchor-name: --words; }"],
    ["lets a holder of the picture scroll", ".rig { overflow: auto; }"],
  ])("a stylesheet that %s still draws the picture only once", async (_, css) => {
    expect(await run("textEdits", { placed: "portrait", css })).toMatchObject({ kept: true, late: 0, asked: [] });
  }, 60_000);

  test.each([
    ["a style that widens the picture", "style", false],
    ["a style on the box that holds the picture", "holder", false],
    ["another picture", "picture", true],
    ["an entrance that plays", "animation", false],
    ["an animation that scales the picture", "scale", false],
    ["an animation that widens the picture", "width", false],
    ["an anchor put on the text", "anchor", false],
    ["text the sweep clears beside the picture", "sweep", false],
  ])("%s beside a text edit shows drawn, drawing only a new picture (I-3670)", async (_, kind, draws) => {
    const result = await run("changes", kind);
    expect(result.late).toBe(0);
    expect(result.shown).toHaveLength(1);
    expect(result.shown[0]!.drawn).toBe(true);
    if (draws) expect(result.asked.length).toBeGreaterThan(0);
    else expect(result.asked).toEqual([]);
  }, 60_000);

  test.each([
    ["in a beat", false],
    ["by itself", true],
  ])("an unchanged picture written %s starts its morph occurrences again after a load, a restart and a reset, and only then", async (_, direct) => {
    const seen = await run<{ step: string; epoch: number; keys: string[]; same: boolean; writes: number }[]>("epochs", direct);
    expect(seen.map(({ step, same }) => [step, same])).toEqual([
      ["none", true],
      ["onLoad", false],
      ["onRestart", false],
      ["onReset", false],
    ]);
    for (const { epoch, keys } of seen) expect(keys).toEqual([String(epoch)]);
    expect(new Set(seen.map(({ epoch }) => epoch)).size).toBe(4);
  }, 60_000);

  test("an animation repeated on a standing picture leaves the picture's morph occurrences as they are", async () => {
    const { same, epoch, keys } = await run<{ same: boolean; epoch: number; keys: string[] }>("repeatedAnimation", undefined);
    expect(epoch).toBeGreaterThan(0);
    expect(keys).toEqual([String(epoch)]);
    expect(same).toBe(true);
  }, 60_000);
});
