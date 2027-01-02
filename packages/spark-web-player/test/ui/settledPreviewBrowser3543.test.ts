// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { VM_IN_PAGE } from "./harness/vmInPage";

interface Moving {
  owner: string;
  property: string;
  duration: number;
  currentTime: number;
}

interface Sample {
  shown: string;
  colors: string[];
  opacities: string[];
  moving: Moving[];
}

const SOURCE = `replace layout textbox {
  frame {
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

override style.textbox {
  (>> frame) {
    width = "400px"
    padding = "8px"
    font_size = "16px"
    line_height = "20px"
    background_color = "rgb(0, 0, 255)"
    transition = "background-color 0.4s linear"
  }
  (@showing(action)) { (>> frame) { background_color = "rgb(255, 0, 0)" } }
}

override style.dialogue {
  (>> speakername) {
    opacity = 0.5
    transition = "opacity 0.4s linear"
  }
  (@showing(dialogue)) { (>> speakername) { opacity = 1 } }
}

scene start
  SAM: Hello there.
  The door opens.
  SAM: Back again.
  MIA: Seriously?
  Go.
end
`;

const PICTURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const SHOWS_ACTION = '(@showing(action)) { (>> frame) { background_color = "rgb(255, 0, 0)" } }';

const menuAfter = (line: string) => `${SOURCE.slice(0, SOURCE.indexOf("scene start")).replace(SHOWS_ACTION, `${SHOWS_ACTION}
  (@showing(portrait)) { (>> frame) { background_color = "rgb(0, 128, 0)" } }`)}define image.hero {
  src = "${PICTURE}"
}

scene start
  MIA: Before.
  ${line}
  choose
    * Left
      Went left.
  end
end
`;

const lineOf = (text: string, source = SOURCE) => source.split("\n").findIndex((line) => line.includes(text));

const BLUE = "rgb(0, 0, 255)";
const RED = "rgb(255, 0, 0)";
const GREEN = "rgb(0, 128, 0)";

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "settled-preview-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/settledPreviewPage.ts")],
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
  page.evaluate(
    ({ name, args }) => (window as any).settledPreviewProbe[name](...args),
    { name, args },
  ) as Promise<T>;

const open = async (play: boolean, source = SOURCE) => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto(pathToFileURL(join(outDir, "page.html")).href);
  await page.waitForFunction(() => "settledPreviewProbe" in window);
  await call(page, "boot", source, css, play);
  return page;
};

const describeFrames = (frames: Sample[]) =>
  frames
    .map((sample, i) => `${i}: ${sample.colors.join("/")} ${sample.opacities.join("/")} ${sample.moving.map((m) => `${m.owner}.${m.property}`).join(",")}`)
    .join("\n");

const expectSettled = (frames: Sample[], text: string, color: string) => {
  const first = frames.findIndex((sample) => sample.shown === text);
  expect(first, `the clicked line shows during the recording\n${describeFrames(frames)}`).toBeGreaterThanOrEqual(0);
  for (const sample of frames.slice(first)) {
    expect(sample.moving, `no author transition runs once the clicked line shows\n${describeFrames(frames)}`).toEqual([]);
    expect(sample.colors, `the frame shows its settled colour from the first frame of the clicked line\n${describeFrames(frames)}`).toEqual([color]);
  }
  return frames.slice(first);
};

describe("in Chromium, a click on a line in the stopped preview (I-3543)", () => {
  test("shows elements that stay on screen at their settled look in the first frame, with no author transition running afterwards", async () => {
    const page = await open(false);
    try {
      const hello = await call<Sample[]>(page, "preview", lineOf("SAM: Hello there."));
      expectSettled(hello, "Hello there.", BLUE);
      const door = await call<Sample[]>(page, "preview", lineOf("The door opens."));
      expectSettled(door, "The door opens.", RED);
      const back = await call<Sample[]>(page, "preview", lineOf("SAM: Back again."));
      for (const sample of expectSettled(back, "Back again.", BLUE)) {
        expect(sample.opacities).toEqual(["1"]);
      }
      const mia = await call<Sample[]>(page, "preview", lineOf("MIA: Seriously?"));
      expectSettled(mia, "Seriously?", BLUE);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("leaves the author's transitions running to their end when Replay beat plays a line that finishes before them", async () => {
    const page = await open(false);
    try {
      await call<Sample[]>(page, "preview", lineOf("MIA: Seriously?"));
      const frames = await call<Sample[]>(page, "replay", lineOf("Go."));
      const times = frames.flatMap((sample) =>
        sample.moving.filter((m) => m.owner === "frame" && m.property === "background-color").map((m) => m.currentTime),
      );
      expect(times.length, `the frame's background-color transition runs when the beat plays\n${describeFrames(frames)}`).toBeGreaterThan(0);
      expect(Math.max(...times), `the transition is not cut when the played beat settles\n${describeFrames(frames)}`).toBeGreaterThan(350);
      expect(frames.at(-1)!.colors).toEqual([RED]);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("runs the author's transitions from the line before when Replay beat plays the line already on screen (I-5093)", async () => {
    const page = await open(false);
    try {
      const frames = await call<Sample[]>(page, "replayShown", lineOf("MIA: Seriously?"), lineOf("Go."));
      const blue = frames.map((sample) => Number(sample.colors[0]!.slice(4, -1).split(",")[2]));
      const start = blue.findIndex((value) => value > 200);
      expect(start, `the frame starts from the colour of the line before\n${describeFrames(frames)}`).toBeGreaterThanOrEqual(0);
      expect(blue.slice(0, start).every((value) => value === 0), `only the still shows before that\n${describeFrames(frames)}`).toBe(true);
      expect(new Set(blue.slice(start)).size, `the colour passes through the values between\n${describeFrames(frames)}`).toBeGreaterThan(5);
      expect(frames.at(-1)!.colors).toEqual([RED]);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  describe.each([
    { line: "The door opens.", shows: "The door opens.", color: RED, opacities: [] },
    { line: "SAM: [[show portrait hero]] Hello there.", shows: "Hello there.", color: GREEN, opacities: ["1"] },
  ])("a menu after `$line` (I-5099)", ({ line, shows, color, opacities }) => {
    const source = menuAfter(line);

    const expectStandsStill = (frames: Sample[]) => {
      expect(frames.length).toBeGreaterThan(10);
      for (const sample of frames) {
        expect(sample, describeFrames(frames)).toMatchObject({ shown: shows, colors: [color], opacities, moving: [] });
      }
    };

    test("leaves the line's look standing when the game plays into it", async () => {
      const page = await open(true, source);
      try {
        await call<Sample[]>(page, "advance");
        expectStandsStill(await call<Sample[]>(page, "advance"));
      } finally {
        await page.context().close();
      }
    }, 120_000);

    test("leaves the line's look standing when Replay beat plays it, where a replay of the line itself moves", async () => {
      const page = await open(false, source);
      try {
        const played = await call<Sample[]>(page, "replayRouted", lineOf(line, source));
        expect(played.some((sample) => sample.moving.length > 0), describeFrames(played)).toBe(true);
        expectStandsStill(await call<Sample[]>(page, "replayRouted", lineOf("choose", source)));
      } finally {
        await page.context().close();
      }
    }, 120_000);
  });

  test("leaves the author's transitions running when the game plays from one line to the next", async () => {
    const page = await open(true);
    try {
      const frames = await call<Sample[]>(page, "advance");
      expect(
        frames.some((sample) => sample.moving.some((m) => m.owner === "frame" && m.property === "background-color")),
        `the frame's background-color transition runs when the game plays into the action\n${describeFrames(frames)}`,
      ).toBe(true);
      expect(frames.at(-1)!.colors).toEqual([RED]);
    } finally {
      await page.context().close();
    }
  }, 120_000);
});
