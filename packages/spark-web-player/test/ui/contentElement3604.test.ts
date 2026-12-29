// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { VM_IN_PAGE } from "./harness/vmInPage";

declare const window: {
  styleRanks: {
    boot(source: string, css: string, width: number, height: number): Promise<void>;
    run(frames: number): Promise<void>;
    click(): Promise<void>;
  };
};

const VIEW = { width: 1000, height: 700 };

const DIALOGUE = "rgb(12, 34, 56)";
const OTHER = "rgb(200, 100, 0)";

const PEOPLE = `define character.mia {
  name = "MIA"
}
`;

interface Drawn {
  name: string;
  words: string;
  color: string;
}

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "content-element-"));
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

async function showing<T>(source: string, body: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: VIEW });
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleRanks" in window);
    await page.evaluate(([story, sheet, width, height]) => window.styleRanks.boot(story, sheet, width, height), [
      source,
      css,
      VIEW.width,
      VIEW.height,
    ] as const);
    return await body(page);
  } finally {
    await context.close();
  }
}

const drawn = (page: Page, selector: string): Promise<Drawn[]> =>
  page.evaluate(
    (wanted) =>
      Array.from(document.querySelectorAll<HTMLElement>(`#game-ui ${wanted}`))
        .filter((el) => el.checkVisibility())
        .map((el) => ({ name: el.className, words: el.innerText.trim(), color: getComputedStyle(el).color })),
    selector,
  );

const next = async (page: Page) => {
  await page.evaluate(() => window.styleRanks.click());
  await page.evaluate(() => window.styleRanks.run(12));
};

describe("content on the page (I-3604)", () => {
  const PHONE = `${PEOPLE}
layout phone {
  content.said #kind=dialogue #clear { text }
  content.told #kind=action #clear { text }
  content.seal #kind=dialogue #clear { decoration "x" }
}

define style.phone {
  (>> content) {
    color = "${OTHER}"
    (#kind=dialogue) { color = "${DIALOGUE}" }
  }
}

scene start
  [[open phone]] mia: <speed=0>Spoken.
  <speed=0>Narrated.
end
`;

  test("a layout's nested style reaches the content of one kind and leaves the others alone", async () => {
    await showing(PHONE, async (page) => {
      const spoken = (await drawn(page, ".content")).filter(({ name }) => !name.includes("seal"));
      expect(spoken).toEqual([{ name: expect.stringContaining("said"), words: "Spoken.", color: DIALOGUE }]);
      expect((await drawn(page, ".seal")).map(({ words }) => words)).toEqual(["x"]);
      await next(page);
      expect(await drawn(page, ".content")).toEqual([
        { name: expect.stringContaining("told"), words: "Narrated.", color: OTHER },
      ]);
    });
  }, 120_000);

  test("a line that an author's layout takes leaves the text box the story holds open without its words", async () => {
    const source = `${PEOPLE}
layout duel {
  content #kind=dialogue #variant=left { text }
}

scene start
  [[open textbox]] mia: <speed=0>Before.
  mia [left]: <speed=0>Taken.
  mia: <speed=0>After.
end
`;
    await showing(source, async (page) => {
      const words = async () => ({
        box: (await drawn(page, ".textbox .content[data-kind=dialogue]")).map((line) => line.words),
        speaker: (await drawn(page, ".textbox .speakername")).map((line) => line.words),
        duel: (await drawn(page, ".content")).map((line) => line.words),
      });
      const boxed = (line: string) => ({ box: [expect.stringContaining(line)], speaker: [expect.stringContaining("MIA")], duel: [] });
      expect(await words()).toEqual(boxed("Before."));
      await next(page);
      expect(await words()).toEqual({ box: [], speaker: [], duel: ["Taken."] });
      await next(page);
      expect(await words()).toEqual(boxed("After."));
    });
  }, 120_000);
});
