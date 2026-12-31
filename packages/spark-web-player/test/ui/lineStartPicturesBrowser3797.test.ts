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
  location: string;
  caption: string;
  name: string;
}

const BEFORE = "Hello there.";

const SOURCE = (line: string, arrival: string, written = "") => `override config.ui {
  layouts_initial = { }
}

define image.dawn {
  src = "https://example.com/dawn.png"
}

define image.dusk {
  src = "https://example.com/dusk.png"
}

layout panel {
  note { text "Panel" }
}

define style.panel {
  (>> note) {
    opacity = 1
    transition = "opacity 0.6s linear"
    (@initial) { opacity = 0 }
  }
}

replace layout stage {
  backdrop {
    image
  }
}
replace layout main {
  content.said #kind=dialogue #clear { text }
  content.told #kind=action #clear { text }
  location { text }
  caption { text }
  speakername #clear { text }
}

override style.main {
  (>> said) {
    color = "rgb(255, 255, 255)"
  }
  (>> told) {
    color = "rgb(255, 255, 255)"
    opacity = 1
    transition = "opacity ${arrival} linear"
    (@initial) { opacity = 0 }
  }
}

scene start
  [[show backdrop dawn]]
  SAM: ${BEFORE}${written}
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

async function advance(line: string, arrival: string, ms: number, written = ""): Promise<Sample[]> {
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
      [SOURCE(line, arrival, written), css, BEFORE, ms] as const,
    )) as Sample[];
  } finally {
    await context.close();
  }
}

const describeFrames = (frames: Sample[]) =>
  frames.map((s, i) => `${i}: ${Math.round(s.at)} ms ${s.background} old=${s.old} letters=${s.letters} location=${s.location} caption=${s.caption} name=${s.name}`).join("\n");

describe("in Chromium, a background written at the start of a line (I-3797)", () => {
  test.each([
    ["beside a text box that fades in, with the words", "[[show backdrop dusk]] The sky darkens.", "0.4s", 1200, 0, 3],
    ["when nothing moves and the words begin with a pause", "SAM: [[show backdrop dusk]] <wait=0.9>The sky darkens.", "0s", 1800, 800, Infinity],
  ])("changes in the frame the old line goes, %s", async (_, line, arrival, ms, wordsAfter, framesAfter) => {
    const frames = await advance(line, arrival, ms);
    const told = describeFrames(frames);
    expect(frames[0], told).toMatchObject({ background: "dawn", old: true });
    const gone = frames.findIndex((sample) => !sample.old);
    const changed = frames.findIndex((sample) => sample.background.includes("dusk"));
    expect(gone, told).toBeGreaterThan(0);
    expect(changed, told).toBe(gone);
    expect(frames[changed]!.at, told).toBeLessThan(600);
    const typed = frames.findIndex((sample) => sample.letters > 0);
    expect(typed, told).toBeGreaterThanOrEqual(changed);
    expect(typed - changed, told).toBeLessThanOrEqual(framesAfter);
    expect(frames[typed]!.at - frames[changed]!.at, told).toBeGreaterThanOrEqual(wordsAfter);
  }, 120_000);

  const first = (frames: Sample[], shown: (sample: Sample) => boolean) => frames.find(shown)?.at ?? Infinity;

  test("text written elsewhere before a waiting picture shows as the line starts, and text written after it with the words", async () => {
    const line = "(write location Beach)\n  [[open panel]] [[show backdrop dusk over 2s wait]] (write caption Noon) The sky darkens.";
    const frames = await advance(line, "0s", 2800, " (write location Home) (write caption Dawn)");
    const told = describeFrames(frames);
    expect(frames[0], told).toMatchObject({ location: "Home", caption: "Dawn" });
    const location = first(frames, (sample) => sample.location === "Beach");
    const caption = first(frames, (sample) => sample.caption === "Noon");
    expect(location, told).toBe(first(frames, (sample) => sample.background.includes("dusk")));
    expect(caption, told).toBeGreaterThan(1900);
    expect(Math.abs(caption - first(frames, (sample) => sample.letters > 0)), told).toBeLessThan(200);
  }, 120_000);

  test("a speaker's name shows as the line starts, and what the line writes over it after a waiting picture shows with the words", async () => {
    const line = "MIA: [[open panel]] [[show backdrop dusk over 2s wait]] (write speakername Alice) The sky darkens.";
    const frames = await advance(line, "0s", 2800);
    const told = describeFrames(frames);
    const name = first(frames, (sample) => sample.name === "MIA");
    const over = first(frames, (sample) => sample.name === "Alice");
    expect(name, told).toBe(first(frames, (sample) => sample.background.includes("dusk")));
    expect(over, told).toBeGreaterThan(1900);
    expect(Math.abs(over - first(frames, (sample) => sample.letters > 0)), told).toBeLessThan(200);
  }, 120_000);
});
