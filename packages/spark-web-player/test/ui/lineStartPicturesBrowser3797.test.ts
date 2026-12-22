// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { VM_IN_PAGE } from "./harness/vmInPage";

interface Sample {
  at: number;
  background: string;
  old: boolean;
  letters: number;
}

const BEFORE = "Hello there.";

const SOURCE = (line: string, arrival: string) => `define config.ui {
  layouts_initial = { }
}

define image.dawn {
  src = "https://example.com/dawn.png"
}

define image.dusk {
  src = "https://example.com/dusk.png"
}

view main {
  backdrop {
    image
  }
  dialogue #clear { text }
  action #clear { text }
}

define style.dialogue {
  color = "rgb(255, 255, 255)"
}

define style.action {
  color = "rgb(255, 255, 255)"
  opacity = 1
  transition = "opacity ${arrival} linear"
  (@initial) { opacity = 0 }
}

scene start
  [[show backdrop dawn]]
  SAM: ${BEFORE}
  ${line}
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "line-start-pictures-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/lineStartPicturesPage.ts")],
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

async function advance(line: string, arrival: string, ms: number): Promise<Sample[]> {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "lineStartProbe" in window);
    return (await page.evaluate(
      async ([source, css, before, ms]) => {
        const probe = (window as any).lineStartProbe;
        await probe.boot(source, css);
        return probe.advance(before, ms);
      },
      [SOURCE(line, arrival), css, BEFORE, ms] as const,
    )) as Sample[];
  } finally {
    await context.close();
  }
}

const describeFrames = (frames: Sample[]) =>
  frames.map((s, i) => `${i}: ${Math.round(s.at)} ms ${s.background} old=${s.old} letters=${s.letters}`).join("\n");

describe("in Chromium, a background written at the start of a line (I-3797)", () => {
  test.each([
    ["while the text box still arrives", "[[show backdrop dusk]] The sky darkens.", "0.4s", 1200, 380],
    ["when nothing moves and the words begin with a pause", "SAM: [[show backdrop dusk]] <wait=0.9>The sky darkens.", "0s", 1800, 800],
  ])("changes in the frame the old line goes, %s", async (_, line, arrival, ms, wordsAfter) => {
    const frames = await advance(line, arrival, ms);
    const told = describeFrames(frames);
    expect(frames[0], told).toMatchObject({ background: "dawn", old: true });
    const gone = frames.findIndex((sample) => !sample.old);
    const changed = frames.findIndex((sample) => sample.background.includes("dusk"));
    expect(gone, told).toBeGreaterThan(0);
    expect(changed, told).toBe(gone);
    expect(frames[changed]!.at, told).toBeLessThan(600);
    const typed = frames.findIndex((sample) => sample.letters > 0);
    expect(typed, told).toBeGreaterThan(changed);
    expect(frames[typed]!.at - frames[changed]!.at, told).toBeGreaterThan(wordsAfter);
  }, 120_000);
});
