// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

interface Entry {
  text: string;
  top: number;
  bottom: number;
  height: number;
  visibility: string;
  opacity: number;
  layoutMoving: boolean;
}

interface Sample {
  shown: string;
  stream: { top: number; bottom: number; height: number };
  entries: Entry[];
}

interface Across {
  frames: Sample[];
  moves: Sample[][];
  settled: Sample;
}

const PHONE = (stack: string) => `define RAFFLES as character with
  name = "RAFFLES"
end

define BUNNY as character with
  name = "BUNNY"
end

layout phone {
  handset {
    stream.thread {
      dialogue.bubble { text }
    }
  }
}

stream phone {
  advance = auto
  pause = 0.6s
  clear = run
  carry = 1
  stack = ${stack}
}

style thread {
  gap = 6px
}

style bubble {
  transition-property = opacity, translate, layout
  transition-duration = 0.38s
  transition-timing-function = linear
  @initial { opacity = 0; translate = 0 12px }
  @hide { opacity = 0; transition-duration = 0.22s }
}

scene start
  [[open phone]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  RAFFLES: still locked
  BUNNY: Anything you can do about it? >
  RAFFLES: maybe
  RAFFLES: could try picking it
end
`;

const CARRIED = "Anything you can do about it?";
const FIRST = "maybe";
const LAST = "could try picking it";

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "stream-clear-once-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/streamStackPage.ts")],
    bundle: true,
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

const call = <T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(
    ({ name, args }) => (window as any).stackProbe[name](...args),
    { name, args },
  ) as Promise<T>;

const open = async (source: string) => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto(pathToFileURL(join(outDir, "page.html")).href);
  await page.waitForFunction(() => "stackProbe" in window);
  await call(page, "start", source, css, "position: relative; width: 640px; height: 480px;");
  return page;
};

const near = (actual: number, expected: number, label: string) =>
  expect(Math.abs(actual - expected), `${label}: ${actual} against ${expected}`).toBeLessThan(0.6);

const entry = (sample: Sample, text: string) => sample.entries.find((e) => e.text === text);

const heightChanges = (heights: number[]) =>
  heights.slice(1).filter((height, index) => Math.abs(height - heights[index]!) >= 0.6).length;

describe.each(["bottom", "top"])("in Chromium, a clear in a stream that fits its box with `stack = %s` (I-3169)", (stack) => {
  let page: Page;
  let before: Sample;
  let clear: Across;

  beforeAll(async () => {
    page = await open(PHONE(stack));
    before = await call<Sample>(page, "until", CARRIED);
    clear = await call<Across>(page, "across", FIRST);
  }, 120_000);

  afterAll(async () => {
    await page?.context().close();
  });

  const all = () => [before, ...clear.frames, ...clear.moves.flat(), clear.settled];

  test("never makes the box taller than the taller of the two pages", () => {
    const tallest = Math.max(before.stream.height, clear.settled.stream.height);
    for (const sample of all()) {
      expect(sample.stream.height, `height while "${sample.shown}" shows`).toBeLessThanOrEqual(tallest + 0.6);
    }
    expect(Math.abs(clear.settled.stream.height - before.stream.height)).toBeGreaterThan(0.6);
  });

  test("changes the box's size once, from the leaving page's size to the new page's", () => {
    const heights = [before, ...clear.frames, clear.settled].map((sample) => sample.stream.height);
    expect(heightChanges(heights), heights.join(", ")).toBe(1);
    const leaving = clear.frames.filter((sample) => entry(sample, "doors locked"));
    expect(leaving.length).toBeGreaterThan(0);
    for (const sample of leaving) {
      near(sample.stream.height, before.stream.height, "height while the first page leaves");
    }
  });

  test("moves the carried entry by one layout motion across the clear and the first line's arrival", () => {
    const moving = clear.moves.filter((frames) => entry(frames[0]!, CARRIED)?.layoutMoving);
    expect(moving).toHaveLength(1);
  });
});

describe("in Chromium, the carried entry of a bottom-stacking stream across a clear (I-3169)", () => {
  let page: Page;
  let clear: Across;
  let last: Sample;

  beforeAll(async () => {
    page = await open(PHONE("bottom"));
    await call<Sample>(page, "until", CARRIED);
    clear = await call<Across>(page, "across", FIRST);
    last = (await call<{ settled: Sample }>(page, "line", LAST)).settled;
  }, 120_000);

  afterAll(async () => {
    await page?.context().close();
  });

  test("goes straight to the place above the first line, whose room is at the bottom", () => {
    const settled = clear.settled;
    const carried = entry(settled, CARRIED)!;
    const first = entry(settled, FIRST)!;
    near(first.bottom, settled.stream.bottom, "the first line at the bottom");
    near(carried.bottom + 6, first.top, "the carried entry just above the first line");
    const [motion] = clear.moves.filter((frames) => entry(frames[0]!, CARRIED)?.layoutMoving);
    near(entry(motion!.at(-1)!, CARRIED)!.top, carried.top, "the carried entry's motion ends at that place");
    const arriving = clear.frames.filter((sample) => (entry(sample, FIRST)?.opacity ?? 0) > 0);
    expect(arriving.length).toBeGreaterThan(0);
    for (const frame of arriving) {
      near(entry(frame, CARRIED)!.top, carried.top, `the carried entry keeps its place while "${FIRST}" arrives`);
    }
  });

  test("is at the top of the page once the run's last line has landed", () => {
    const carried = entry(last, CARRIED)!;
    near(carried.top, last.stream.top, "the carried entry at the top");
    expect(entry(last, LAST)!.top).toBeGreaterThan(entry(last, FIRST)!.top);
    near(entry(last, LAST)!.bottom, last.stream.bottom, "the last line at the bottom");
  });
});
