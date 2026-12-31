// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Moment, Seen } from "./harness/leavingPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const story = (lines: string, { swap = "", styles = "" } = {}) => `override config.ui {
  layouts_initial = { "main" }
}

define animation.forever {
  keyframes { { rotate = "0deg" }, { rotate = "360deg" } }
  timing { duration = "0.3s", iterations = "infinite" }
}

replace layout main {
  content.narrated #kind=action #clear { text }
}

layout menu {
  frame ${swap} {
    slot { home | settings }
  }
}

layout home {
  text "Home"
}

layout settings {
  text "Settings"
}

layout phone {
  text "Phone"
}

replace layout chat {
  stream ${swap} {
    template.entry #kind=dialogue { text }
  }
}

${styles}

scene start
  <speed=0>One.
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const LONG = "Two is on its way, and it says enough to be typing for a good while yet.";

const LETTERS = LONG.replaceAll(" ", "").length;

const FADING = `opacity = 1
  transition = "opacity 0.6s linear"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }`;

const FADES = `define style.phone {
  ${FADING}
}`;

const ENTRY_FADES = `override style.chat {
  (>> entry) {
  ${FADING}
  }
}`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "wait-holds-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/leavingPage.ts")],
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
}, 60_000);

const call = <T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(({ name, args }) => (window as any).leavingProbe[name](...args), { name, args }) as Promise<T>;

const inPage = async (source: string, run: (page: Page) => Promise<void>) => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "leavingProbe" in window);
    await call(page, "boot", source, css, true);
    await call(page, "watch", [], 100);
    await call(page, "settled");
    await run(page);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
};

const shown = (seen: readonly Seen[] | undefined) => Math.max(0, ...(seen ?? []).map((each) => each.shown));

const press = async (page: Page, moving: string, ms: number) => {
  const moments = await call<Moment[]>(page, "press", [moving, ".narrated"], ms);
  const frames = moments.map(({ at, seen }) => ({
    at,
    moving: shown(seen[moving]),
    count: seen[moving]!.length,
    words: seen[".narrated"]!.filter(({ letters }) => letters > 0).map(({ text }) => text).join(""),
    letters: Math.max(0, ...seen[".narrated"]!.map(({ letters }) => letters)),
  }));
  const told = frames.map((frame, i) => `${i}: ${Math.round(frame.at)} ${frame.moving.toFixed(2)} x${frame.count} "${frame.words}" ${frame.letters}`).join("\n");
  const firstWords = frames.findIndex(({ words }) => words.includes("T"));
  return { frames, told, firstWords };
};

const SOON_MS = 150;

describe("in Chromium, a line with only directives moves on at once and a `wait` holds until its motion has ended (#3804)", () => {
  test.each([
    ["`using`", "[[open phone using fade over 0.6s]]", ""],
    ["the layout's own styles", "[[open phone]]", FADES],
  ])("without `wait` the next line types while the layout arrives by %s, and one click finishes both", async (_, line, styles) => {
    await inPage(story(`${line}\n${LONG}\nThree.`, { styles }), async (page) => {
      const { frames, told, firstWords } = await press(page, ".phone", 400);
      expect(frames[firstWords]?.moving, told).toBeLessThan(0.5);
      expect(frames.at(-1)!.moving, told).toBeLessThan(1);
      expect(frames.at(-1)!.letters, told).toBeLessThan(LETTERS);
      const next = await press(page, ".phone", 150);
      expect(next.frames.at(-1), next.told).toMatchObject({ moving: 1, letters: LETTERS });
    });
  }, 60_000);

  test.each([
    ["`using`", "[[open phone using fade over 0.6s wait]]", "", 600],
    ["the layout's own styles", "[[open phone wait]]", FADES, 600],
    ["a `with` that never ends", "[[open phone using fade over 0.6s with forever wait]]", "", 600],
    ["a `with` that ends last", "[[open phone using fade over 0.2s with forever after 0.3s over 0.6s once wait]]", "", 900],
  ])("a `wait` holds the next line until the end of %s", async (_, line, styles, length) => {
    await inPage(story(`${line}\n${LONG}`, { styles }), async (page) => {
      const { frames, told, firstWords } = await press(page, ".phone", length + 600);
      const began = frames.findIndex(({ count }) => count > 0);
      const held = frames[firstWords]!.at - frames[began]!.at;
      expect(frames[firstWords]!.moving, told).toBe(1);
      expect(held, told).toBeGreaterThan(length - 40);
      expect(held, told).toBeLessThan(length + SOON_MS);
    });
  }, 60_000);

  test("with `#swap=wait` a `wait` holds until both halves have played", async () => {
    await inPage(story(`[[open menu to home]] <speed=0>So.\n[[open menu to settings using fade over 0.5s wait]]\n${LONG}`, { swap: "#swap=wait" }), async (page) => {
      await press(page, ".home", 300);
      const { frames, told, firstWords } = await press(page, ".settings", 1500);
      expect(frames[firstWords]!.moving, told).toBe(1);
      expect(frames[firstWords]!.at, told).toBeGreaterThan(1000 - 40);
      expect(frames[firstWords]!.at, told).toBeLessThan(1000 + 2 * SOON_MS);
    });
  }, 60_000);

  test("before the words that go on in a box whose height moves, it holds them and leaves the words before on screen", async () => {
    const styles = "override style.main {\n  (>> narrated) {\n    width = 200px\n    transition = \"height 0.2s\"\n  }\n}";
    await inPage(story(`Abso.. >\n.. [[open phone using fade over 0.6s wait]] lutely. ${LONG}`, { styles }), async (page) => {
      const before = await press(page, ".phone", 500);
      const standing = before.frames.at(-1)!.letters;
      expect(standing, before.told).toBeGreaterThan(3);
      const { frames, told } = await press(page, ".phone", 1200);
      const began = frames.findIndex(({ count }) => count > 0);
      const typing = frames.findIndex(({ letters }) => letters > standing);
      expect(Math.min(...frames.map(({ letters }) => letters)), told).toBe(standing);
      expect(frames[typing]!.moving, told).toBe(1);
      expect(frames[typing]!.at - frames[began]!.at, told).toBeLessThan(600 + SOON_MS);
    });
  }, 60_000);

  test.each([
    ["the end of the line", "", `[[clear chat wait]]\n${LONG}`, true],
    ["the end of the line, with `#swap=wait`", "#swap=wait", `[[clear chat wait]]\n${LONG}`, true],
    ["the words after it", "", `[[clear chat wait]] ${LONG}`, true],
    ["nothing without `wait`", "", `[[clear chat]]\n${LONG}`, false],
  ])("a `[[clear]]` of a stream whose entries fade away holds %s", async (_, swap, line, waits) => {
    await inPage(story(`[[open chat]]\nMIA: <speed=0>Hi.\n${line}`, { swap, styles: ENTRY_FADES }), async (page) => {
      const before = await press(page, ".entry", 900);
      expect(before.frames.at(-1)!.moving, before.told).toBe(1);
      const { frames, told, firstWords } = await press(page, ".entry", 1200);
      const gone = frames.findIndex(({ count }) => count === 0);
      if (waits) {
        expect(frames[firstWords]!.moving, told).toBeLessThan(0.05);
        expect(frames[firstWords]!.at, told).toBeGreaterThan(600 - 40);
        expect(frames[firstWords]!.at, told).toBeLessThan(600 + 2 * SOON_MS);
      } else {
        expect(frames[firstWords]!.moving, told).toBeGreaterThan(0.5);
      }
      expect(gone, told).toBeGreaterThan(0);
    });
  }, 60_000);

  test("before the words a `wait` holds them, and after them it holds only the end of the line", async () => {
    await inPage(story(`[[open phone using fade over 0.6s wait]] Two.\nTwo. [[close phone using fade over 0.6s wait]] >>\nThree.`), async (page) => {
      const before = await press(page, ".phone", 1000);
      expect(before.frames[before.firstWords]!.moving, before.told).toBe(1);
      const { frames, told } = await press(page, ".phone", 1000);
      const leaving = frames.filter(({ moving }) => moving > 0 && moving < 1);
      expect(leaving.length, told).toBeGreaterThan(5);
      expect(leaving.some(({ words }) => words.startsWith("Two")), told).toBe(true);
      expect(leaving.some(({ words }) => words.startsWith("Th")), told).toBe(false);
      expect(frames.at(-1)!.words, told).toMatch(/^Th/);
    });
  }, 60_000);
});
