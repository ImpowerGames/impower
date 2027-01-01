import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, expect } from "vitest";
import type { Moment, Seen } from "./leavingPage";
import { VM_IN_PAGE } from "./vmInPage";

export interface Look {
  stream?: string;
  pause?: string;
  outer?: string;
  hall?: string;
  beside?: string;
  template?: string;
  thread?: string;
  bubble?: string;
  extra?: string;
  first?: string;
  next?: string;
}

export const FIRST = `mia [in]: <speed=0>one
mia [in]: <speed=0>two
mia [in]: <speed=0>three >`;

const NEXT = `mia [in]: <speed=0>four
mia [in]: <speed=0>five >`;

export const BUBBLE_LOOK = `position = "static"
    height = "40px"
    flex_shrink = 0
    opacity = 1
    background = "rgb(0, 0, 200)"
    transition = "opacity 0.4s linear, layout 0.4s linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }`;

export const story = ({ stream = "#replace=run", pause = "0.4s", outer = "", hall = "", beside = "", template = "", thread = "", bubble = "", extra = "", first = FIRST, next = NEXT }: Look) => `define character.mia {
  name = "MIA"
}

store shown = true

replace layout main {
  content.narrated #kind=action #clear { text }
  hall${outer} {
    stream.thread #advance=auto #pause=${pause} ${stream} {
      template.bubble #kind=dialogue #variant=in { text }
      template.bubble.reply #kind=dialogue #variant=out #add=after { text }
      ${template}
    }
    content.draft #kind=dialogue #variant=out #clear { text }
    ${beside}
  }
  below { text "Below" }
}

override style.main {
  (>> narrated) {
    position = "absolute"
    inset = 0
  }
  (>> hall) {
    position = "relative"
    display = "block"
    width = "300px"
    ${hall}
  }
  (>> below) {
    position = "static"
    height = "20px"
    transition = "layout 0.4s linear"
  }
  (>> thread) {
    position = "static"
    display = "flex"
    flex_direction = "column"
    gap = "6px"
    transition = "layout 0.4s linear"
    ${thread}
  }
  (>> bubble) {
    ${BUBBLE_LOOK}
    ${bubble}
  }
}

${extra}

scene start
${[first, next]
  .join("\n")
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

export const call = <T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(({ name, args }) => (window as any).leavingProbe[name](...args), { name, args }) as Promise<T>;

export const BUBBLE = ".thread .bubble";

export const reach = async (page: Page, last: string) => {
  for (let i = 0; i < 100; i += 1) {
    const { seen } = (await call<Moment[]>(page, "watch", [BUBBLE], 60)).at(-1)!;
    if (seen[BUBBLE]!.some(({ text, shown }) => text === last && shown === 1)) {
      await call(page, "settled");
      return;
    }
  }
  throw new Error(`"${last}" never came`);
};

export interface Drawn {
  at: number;
  height: number;
  below: number;
  old: Seen[];
  next: Seen[];
}

export const press = async (page: Page, old: readonly string[], ms: number): Promise<{ frames: Drawn[]; told: string }> => {
  const moments = await call<Moment[]>(page, "press", [BUBBLE, ".thread", ".below"], ms);
  const frames = moments.map(({ at, seen }) => ({
    at,
    height: seen[".thread"]![0]!.height,
    below: seen[".below"]![0]!.y,
    old: seen[BUBBLE]!.filter(({ text }) => old.includes(text)),
    next: seen[BUBBLE]!.filter(({ text }) => !old.includes(text)),
  }));
  const each = ({ text, y, shown, leaving }: Seen) => `${text}@${y.toFixed(1)}/${shown.toFixed(2)}${leaving ? "-" : ""}`;
  const told = frames
    .map(({ at, height, below, old, next }, i) => `${i}: ${Math.round(at)} height=${height.toFixed(1)} below=${below.toFixed(1)} ${[...old, ...next].map(each).join(" ")}`)
    .join("\n");
  return { frames, told };
};

export const OLD = ["one", "two", "three"];

export const SCROLLED = `height = "100px"
  overflow_y = "auto"`;

export const near = (actual: number, expected: number, told: string) => expect(Math.abs(actual - expected), told).toBeLessThan(0.6);

export const goesOnce = (heights: readonly number[], told: string) => {
  const steps = heights.slice(1).map((height, i) => height - heights[i]!);
  expect(steps.every((step) => step > -0.6) || steps.every((step) => step < 0.6), told).toBe(true);
};

export const staysPut = (frames: readonly Drawn[], told: string) => {
  const from = new Map(frames[0]!.old.map(({ id, y }) => [id, y]));
  for (const { id, y, leaving } of frames.flatMap(({ old }) => old)) {
    if (leaving) {
      near(y, from.get(id)!, told);
    }
  }
};

export const parted = (frames: readonly Drawn[], told: string) => {
  const turn = frames.findIndex(({ old }) => old.some(({ leaving }) => leaving));
  const over = frames.findIndex(({ old }, i) => i > turn && !old.some(({ leaving }) => leaving));
  expect(turn, told).toBeGreaterThan(0);
  expect(over, told).toBeGreaterThan(turn + 3);
  return { before: frames[0]!, turning: frames.slice(turn, over), after: frames.slice(over) };
};

export const named = (entries: readonly Seen[], text: string) => entries.find((entry) => entry.text === text);

export const SLOW_LEAVE = '(@hide) { opacity = 0, transition_duration = "0.7s, 0.4s" }';

export const LONG = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

export function streamPagesBrowser() {
  let outDir: string;
  let browser: Browser;
  let css: string;

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), "stream-pages-"));
    await build({
      entryPoints: [resolve(__dirname, "leavingPage.ts")],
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
    css = readFileSync(resolve(__dirname, "../../../src/spark-web-player.css"), "utf8");
    browser = await chromium.launch();
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    rmSync(outDir, { recursive: true, force: true });
  }, 60_000);

  const inPage = async (source: string, last: string | undefined, run: (page: Page) => Promise<void>, play = true) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(pathToFileURL(join(outDir, "page.html")).href);
      await page.waitForFunction(() => "leavingProbe" in window);
      await call(page, "boot", source, css, play);
      if (play) {
        await (last ? reach(page, last) : call(page, "settled"));
      }
      await run(page);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  };

  return { styles: () => css, inPage };
}
