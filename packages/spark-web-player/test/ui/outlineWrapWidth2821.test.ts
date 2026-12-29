// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { VM_IN_PAGE } from "./harness/vmInPage";

interface StyleRanks {
  boot(source: string, css: string, width: number, height: number): Promise<void>;
  until(selector: string): Promise<void>;
}

declare const window: { styleRanks: StyleRanks };

type Letter = { letter: string; x: number; y: number };

const DESKTOP = { width: 1000, height: 700 };
const PHONE = { width: 390, height: 700 };

const WORDS =
  "The sky turns to a painted dusk over the roofs, and the lamps along the river come on one after another until the whole bank is lit from the bridge to the bend, and nobody on it says a word about the hour.";

const KINDS = [
  ["action", WORDS],
  ["dialogue", `MIA: ${WORDS}`],
  ["title", `^: ${WORDS}`],
  ["heading", `$: ${WORDS}`],
  ["transitional", `%: ${WORDS}`],
] as const;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "outline-wrap-width-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/styleRanksPage.ts")],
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
});

async function layers(kind: string, line: string, size: { width: number; height: number }) {
  const context = await browser.newContext({ viewport: size });
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleRanks" in window);
    await page.evaluate(([story, sheet, width, height]) => window.styleRanks.boot(story, sheet, width, height), [
      `scene start\n  ${line}\nend\n`,
      css,
      size.width,
      size.height,
    ] as const);
    await page.evaluate((selector) => window.styleRanks.until(selector), `.${kind} > .text .textletter`);
    return await page.evaluate((parent) => {
      const letters = (layer: string): Letter[] =>
        Array.from(document.querySelectorAll<HTMLElement>(`#game-ui .${parent} > .${layer} .textletter`))
          .filter((el) => el.textContent!.trim())
          .map((el) => {
            const box = el.getBoundingClientRect();
            return { letter: el.textContent!, x: Math.round(box.x), y: Math.round(box.y) };
          });
      return { stroke: letters("stroke"), text: letters("text") };
    }, kind);
  } finally {
    await context.close();
  }
}

describe.each([
  ["desktop", DESKTOP],
  ["phone", PHONE],
] as const)("the outline of a line that wraps (%s)", (_, size) => {
  test.each(KINDS)(
    "lies on the letters of the %s text",
    async (kind, line) => {
      const { stroke, text } = await layers(kind, line, size);
      expect(text.map(({ letter }) => letter).join("")).toBe(WORDS.replaceAll(" ", ""));
      expect(new Set(text.map(({ y }) => y)).size).toBeGreaterThan(1);
      expect(stroke).toEqual(text);
    },
    60_000,
  );
});
