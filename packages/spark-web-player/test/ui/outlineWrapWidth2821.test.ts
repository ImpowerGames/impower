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

const AUTHOR_STYLES = {
  "no author style": () => "",
  "percentage side padding": (kind: string) => `override style.${kind} {
  (> content) {
    padding_left = "15%"
    padding_right = "5%"
  }
}
`,
  "a tall parent that centres its text": (kind: string) => `override style.${kind} {
  (> content) {
    height = "500px"
    display = "flex"
    flex_direction = "column"
    justify_content = "center"
  }
}
`,
};

const ROW_STYLE = `override style.dialogue {
  (> content) {
    height = "300px"
    display = "flex"
    flex_direction = "row"
    align_items = "flex-end"
    gap = "20px"
  }
}
`;

const TWO_PAIRS = `replace layout main {
  column.pair {
    stroke "First words"
    text "First words"
    stroke "Second words"
    text "Second words"
  }
}
scene start
  Hello.
end
`;

const TITLE_AND_SUBTITLE = `replace layout main {
  column.tile {
    stroke "Title words"
    text "Title words"
    text "Subtitle words"
  }
}
scene start
  Hello.
end
`;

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

const story = (style: string, line: string) => `${style}scene start\n  ${line}\nend\n`;

async function drawn(source: string, parent: string, size: { width: number; height: number }) {
  const context = await browser.newContext({ viewport: size });
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleRanks" in window);
    await page.evaluate(([written, sheet, width, height]) => window.styleRanks.boot(written, sheet, width, height), [
      source,
      css,
      size.width,
      size.height,
    ] as const);
    await page.evaluate((selector) => window.styleRanks.until(selector), `${parent} > .text`);
    return await page.evaluate((selector) => {
      const letters = (layer: Element): Letter[] => {
        const found: Letter[] = [];
        const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode as Text;
          for (let i = 0; i < node.data.length; i += 1) {
            if (node.data[i]!.trim()) {
              const range = document.createRange();
              range.setStart(node, i);
              range.setEnd(node, i + 1);
              const box = range.getBoundingClientRect();
              found.push({ letter: node.data[i]!, x: Math.round(box.x), y: Math.round(box.y) });
            }
          }
        }
        return found;
      };
      const all = (layer: string) => Array.from(document.querySelectorAll(`#game-ui ${selector} > .${layer}`), letters);
      return { strokes: all("stroke"), texts: all("text") };
    }, parent);
  } finally {
    await context.close();
  }
}

async function expectOutlined(style: string, kind: string, line: string, size: { width: number; height: number }) {
  const { strokes, texts } = await drawn(story(style, line), `.${kind} > .content`, size);
  expect(texts).toHaveLength(1);
  expect(texts[0]!.map(({ letter }) => letter).join("")).toBe(WORDS.replaceAll(" ", ""));
  expect(new Set(texts[0]!.map(({ y }) => y)).size).toBeGreaterThan(1);
  expect(strokes).toEqual(texts);
}

describe.each([
  ["desktop", DESKTOP],
  ["phone", PHONE],
] as const)("the outline of a line that wraps (%s)", (_, size) => {
  describe.each(Object.entries(AUTHOR_STYLES))("with %s", (_name, style) => {
    test.each(KINDS)(
      "lies on the letters of the %s text",
      (kind, line) => expectOutlined(style(kind), kind, line, size),
      60_000,
    );
  });
});

test("an outline lies on its text in a parent that lays its children out in a row", () =>
  expectOutlined(ROW_STYLE, "dialogue", `MIA: ${WORDS}`, DESKTOP), 60_000);

test("two outlined texts in one parent each keep their own outline", async () => {
  const { strokes, texts } = await drawn(TWO_PAIRS, ".pair", DESKTOP);
  expect(texts.map((letters) => letters.length)).toEqual([10, 11]);
  expect(strokes).toEqual(texts);
}, 60_000);

test("an outline stays on its own text when a text without an outline follows", async () => {
  const { strokes, texts } = await drawn(TITLE_AND_SUBTITLE, ".tile", DESKTOP);
  expect(texts.map((letters) => letters.length)).toEqual([10, 13]);
  expect(strokes).toEqual(texts.slice(0, 1));
}, 60_000);

test("an offset an author gives the outline is kept", async () => {
  const style = `override style.stroke {
  top = "4px"
  left = "6px"
}
`;
  const { strokes, texts } = await drawn(story(style, "MIA: Short one."), ".dialogue > .content", { width: 1920, height: 1080 });
  expect(strokes).toEqual(texts.map((letters) => letters.map(({ letter, x, y }) => ({ letter, x: x + 6, y: y + 4 }))));
}, 60_000);
