// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

interface ScrollEntry {
  text: string;
  top: number;
  bottom: number;
  visibility: string;
  reserved: boolean;
}

interface ScrollSample {
  shown: string;
  top: number;
  height: number;
  client: number;
  atEnd: boolean;
  entries: ScrollEntry[];
}

const message = (n: number) => `message ${n}`;

const lines = (from: number, to: number) =>
  Array.from(
    { length: to - from + 1 },
    (_, i) => `  RAFFLES: ${message(from + i)}${from + i === to ? " >" : ""}`,
  ).join("\n");

const thread = ({ smooth = false, wrapped = false } = {}) => `define RAFFLES as character with
  name = "RAFFLES"
end

layout phone {
${
  wrapped
    ? `  thread #height=240px {
    stream.messages {
      dialogue.bubble { text }
    }
  }`
    : `  stream.thread.messages #height=240px {
    dialogue.bubble { text }
  }`
}
}

stream phone {
  advance = auto
  pause = 0.6s
  stack = bottom
}

style thread {
  overflow-y = auto
  pointer-events = auto${smooth ? "\n  scroll-behavior = smooth" : ""}
}

style messages {
  gap = 6px
}

style bubble {
  min-height = 50px
  transition-property = opacity, translate, layout
  transition-duration = 0.38s
  transition-timing-function = linear
  @initial { opacity = 0; translate = 0 12px }
}

scene start
  [[open phone]]
${lines(1, 6)}
${lines(7, 10)}
${lines(11, 13)}
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "stream-scroll-"));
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
}, 60_000);


const open = async (
  options: { smooth?: boolean; wrapped?: boolean } = {},
  reducedMotion: "reduce" | "no-preference" = "no-preference",
) => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 }, reducedMotion });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto(pathToFileURL(join(outDir, "page.html")).href);
  await page.waitForFunction(() => "stackProbe" in window);
  await call(page, "start", thread(options), css, "position: relative; width: 640px; height: 480px;");
  return page;
};

const call = <T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(
    ({ name, args }) => (window as any).stackProbe[name](...args),
    { name, args },
  ) as Promise<T>;

const follow = (page: Page, n: number) => call<ScrollSample[]>(page, "follow", message(n));

const entry = (sample: ScrollSample, n: number) => sample.entries.find((e) => e.text === message(n))!;

const near = (actual: number, expected: number, label: string) =>
  expect(Math.abs(actual - expected), `${label}: ${actual} against ${expected}`).toBeLessThan(0.6);

const expectAtEnd = (sample: ScrollSample, n: number) => {
  expect(sample.atEnd, `the stream is at its end once ${message(n)} lands`).toBe(true);
  const newest = entry(sample, n);
  expect(newest.visibility).toBe("visible");
  near(newest.bottom, sample.client, `${message(n)} at the bottom of the box`);
};

const SCROLLERS = [
  { name: "the stream itself", wrapped: false },
  { name: "the element around the stream", wrapped: true },
];

describe("in Chromium, a bottom-stacking stream taller than its box (I-3170)", () => {
  test("scrolls up to an offset of 0 with its first entry's top edge inside the box", async () => {
    const page = await open();
    try {
      const landed = (await follow(page, 6)).at(-1)!;
      expect(landed.height).toBeGreaterThan(landed.client);
      const top = await call<ScrollSample>(page, "read", 0);
      expect(top.top).toBe(0);
      const first = entry(top, 1);
      expect(first.top).toBeGreaterThanOrEqual(-0.5);
      expect(first.top).toBeLessThan(top.client);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  describe.each(SCROLLERS)("when $name scrolls", ({ wrapped }) => {
    test("is at its end after each line of a run lands, in a `clear = never` thread with an earlier run on screen", async () => {
      const page = await open({ wrapped });
      try {
        for (const n of [2, 3, 4, 5, 6]) {
          for (const sample of (await follow(page, n)).slice(-2)) {
            expectAtEnd(sample, n);
          }
        }
        await call(page, "click");
        for (const n of [7, 8, 9, 10]) {
          const samples = await follow(page, n);
          expect(entry(samples.at(-1)!, 1).visibility).toBe("visible");
          for (const sample of samples.slice(-2)) {
            expectAtEnd(sample, n);
          }
        }
      } finally {
        await page.context().close();
      }
    }, 180_000);

    test("keeps a reader who has scrolled up on the entry they are reading while a run starts and its lines land, and follows again once they scroll to the bottom", async () => {
      const page = await open({ wrapped });
      try {
        await follow(page, 6);
        const reading = await call<ScrollSample>(page, "read", 0);
        expect(reading.atEnd).toBe(false);
        const read = entry(reading, 1).top;
        near(read, 0, "the reader reads the first entry at the top of the box");
        await call(page, "click");
        const reserved = await call<ScrollSample>(page, "scrolled");
        expect(reserved.entries.some((e) => e.reserved), "the run has reserved its room").toBe(true);
        near(entry(reserved, 1).top, read, "the read entry when the run starts");
        for (const n of [7, 8, 9, 10]) {
          for (const sample of await follow(page, n)) {
            near(entry(sample, 1).top, read, `the read entry while ${message(n)} lands`);
            expect(sample.atEnd).toBe(false);
          }
        }
        const bottom = await call<ScrollSample>(page, "read", 100_000);
        expect(bottom.atEnd).toBe(true);
        await call(page, "click");
        for (const n of [11, 12, 13]) {
          const samples = await follow(page, n);
          expectAtEnd(samples.at(-1)!, n);
        }
      } finally {
        await page.context().close();
      }
    }, 180_000);
  });

  test("stays at its end in every frame of a run when its style asks for smooth scrolling", async () => {
    const page = await open({ smooth: true });
    try {
      await follow(page, 6);
      await call(page, "click");
      const reserved = await call<ScrollSample>(page, "scrolled");
      expect(reserved.entries.some((e) => e.reserved), "the run has reserved its room").toBe(true);
      expect(reserved.atEnd, "at the end on the frame the run reserves its room").toBe(true);
      for (const n of [7, 8, 9, 10]) {
        for (const sample of await follow(page, n)) {
          expect(sample.atEnd, `at the end in every frame while ${message(n)} lands`).toBe(true);
        }
      }
    } finally {
      await page.context().close();
    }
  }, 180_000);
});

describe("in Chromium, under the reader's reduced-motion setting (I-3170)", () => {
  test("the stream jumps to its end as each line lands", async () => {
    const page = await open({}, "reduce");
    try {
      for (const n of [2, 3, 4, 5, 6]) {
        const samples = await follow(page, n);
        for (const sample of samples) {
          expect(sample.atEnd, `at the end in every frame while ${message(n)} lands`).toBe(true);
        }
        expectAtEnd(samples.at(-1)!, n);
      }
    } finally {
      await page.context().close();
    }
  }, 180_000);
});
