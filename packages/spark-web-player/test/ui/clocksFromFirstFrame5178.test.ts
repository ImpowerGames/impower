// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PictureFile } from "./harness/styleBendPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const STEP_MS = 1000 / 60;

const MOTION_MS = 300;

const SLOW_MS = 60;

const HEARD_MS = 40;

const FULL = 100;

const NARROW = 40;

const FAR = 180;

const drawing = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${inside}</svg>`;

const shape = (name: string, wide: number) =>
  `<g data-name="shape.${name}"><path data-name="shape" d="M${50 - wide / 2},0 L${50 + wide / 2},0 L${50 + wide / 2},100 L${50 - wide / 2},100Z" fill="#204060"/></g>`;

const PICTURES: PictureFile[] = [
  { name: "ui_box", data: drawing(shape("speech default", FULL) + shape("tall", NARROW)) },
  { name: "iris", data: drawing(`<rect width="100" height="100" fill="#a03050"/>`) },
  { name: "toby", data: drawing(`<rect width="100" height="100" fill="#3050a0"/>`) },
];

const TALL = `(@speaker(toby)) { (>> frame) { height = "300px" } }`;

const STILL = `(>> content) { position = "absolute"; left = 0; top = "40px"; width = "280px"; height = "40px" }`;

const BENDS = `(@speaker(toby)) { image = "ui_box:shape.tall" }`;

const STORY = (sizes: string, words: string, bends = BENDS, picture = "[[toby]]") => `define character.iris {
  name = "IRIS"
}

define character.toby {
  name = "TOBY"
}

override config.ui {
  layouts_initial = { "stage" }
}

replace layout stage {
  cast {
    template.actor { portrait #clear { image } }
  }
}

replace layout textbox {
  frame {
    box { image }
    marker
    slot { dialogue | action | title | heading | transitional }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

define animation.slide {
  keyframes {
    (from) { translate = "0px 0px" }
    (to) { translate = "${FAR}px 0px" }
  }
  timing { duration = 0.3, easing = "linear", fill = "both" }
}

override style.stage {
  (>> actor) {
    position = "absolute"
    top = 0
    left = 0
    width = "100px"
    height = "100px"
  }
  (>> portrait) {
    position = "absolute"
    inset = 0
    opacity = 1
    transition = "opacity 0.3s linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

override style.textbox {
  position = "absolute"
  inset = 0
  display = "flex"
  flex_direction = "column"
  justify_content = "flex-end"
  (>> frame) {
    position = "relative"
    width = "300px"
    height = "100px"
    transition = "layout 0.3s linear"
  }
  (>> marker) {
    position = "absolute"
    right = 0
    top = 0
    width = "20px"
    height = "20px"
    background_color = "red"
  }
  (@speaker(toby)) { (>> marker) { animation = "slide" } }
  ${sizes}
}

define style.box {
  position = "absolute"
  left = 0
  top = 0
  width = "100px"
  height = "100px"
  image = "ui_box:shape.speech"
  ${bends}
}

define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.3
    easing = "linear"
  }
}

scene start
  IRIS:
    [[iris]]
    <speed=0>Follow me.
  TOBY:
    ${picture}
    ${words}
  IRIS:
    [[iris]]
    <speed=0>Over the wall.
end
`;

interface Clock {
  name: string;
  time: number;
  start: number | null;
  origin?: number;
}

interface Painted {
  at: number;
  line: string;
  clocks: Clock[];
}

interface Starts {
  line: number;
  resize?: number;
  own?: Record<string, number>;
}

interface Probe {
  boot(source: string, css: string, pictures: PictureFile[]): Promise<void>;
  rest(): Promise<void>;
  click(): void;
  delaySound(ms: number): void;
  watch(box: string, sized: string, ms: number): Promise<unknown>;
  samples(box: string, sized: string): { wide: number }[];
  slowNextLine(ms: number, when: string): void;
  wordStarts(): Starts[];
}

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "first-frame-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/styleBendPage.ts")],
    bundle: true,
    define: VM_IN_PAGE,
    format: "iife",
    outfile: join(outDir, "page.js"),
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    logLevel: "silent",
  });
  writeFileSync(join(outDir, "page.html"), `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`);
  css = readFileSync(resolve(__dirname, "../../src/spark-web-player.css"), "utf8");
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  rmSync(outDir, { recursive: true, force: true });
}, 60_000);

const started = async (source: string, when: string, delay = 0): Promise<{ frames: Painted[]; starts: Starts[] }> => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleBendProbe" in window);
    await page.evaluate(([source, css, pictures]) => (window as unknown as { styleBendProbe: Probe }).styleBendProbe.boot(source, css, pictures), [source, css, PICTURES] as const);
    const seen = await page.evaluate(
      async ({ when, slow, bent, delay }) => {
        const probe = (window as unknown as { styleBendProbe: Probe }).styleBendProbe;
        const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(`#game-ui ${selector}`));
        const targetOf = (animation: Animation) => (animation.effect as KeyframeEffect).target as HTMLElement;
        const nameOf = (animation: Animation): string => {
          const { transitionProperty, animationName } = animation as Animation & { transitionProperty?: string; animationName?: string };
          return targetOf(animation).classList.contains("textletter") ? "letter" : transitionProperty ? "transition" : animationName ? "keyframes" : "player";
        };
        probe.delaySound(delay);
        await probe.rest();
        const before = new Set(document.getAnimations());
        const read = new Set(all(".textletter"));
        const see = (at: number): Painted => ({
          at,
          line: all(".speakername").filter((el) => !el.closest("[data-leaving]")).map((el) => el.textContent!.trim()).join(""),
          clocks: [
            ...document
              .getAnimations()
              .filter((animation) => !before.has(animation) && !read.has(targetOf(animation)) && (nameOf(animation) === "letter" || Number(animation.effect!.getComputedTiming().activeDuration) > 0))
              .map((animation) => {
                const delay = Number(animation.effect!.getComputedTiming().delay);
                return { name: nameOf(animation), time: Number(animation.currentTime) - delay, start: animation.startTime === null ? null : Number(animation.startTime) + delay, origin: Number(animation.startTime) };
              }),
            { name: "bend", time: (100 - probe.samples(".box", ".frame")[0]!.wide) * bent, start: null },
          ],
        });
        const frames = [see(0)];
        const { port1, port2 } = new MessageChannel();
        let watching = true;
        port1.onmessage = ({ data }) => void frames.push(see(data));
        const mark = (at: number) => {
          if (watching) {
            port2.postMessage(at);
            requestAnimationFrame(mark);
          }
        };
        requestAnimationFrame(mark);
        probe.wordStarts();
        probe.slowNextLine(slow, when);
        probe.click();
        await probe.watch(".box", ".frame", 900);
        watching = false;
        return { frames, starts: probe.wordStarts() };
      },
      { when, slow: SLOW_MS, bent: MOTION_MS / (FULL - NARROW), delay },
    );
    expect(errors).toEqual([]);
    return seen;
  } finally {
    await context.close();
  }
};

const summed = (frames: Painted[], starts: Starts[]) =>
  [
    JSON.stringify(starts),
    ...frames.map(({ at, line, clocks }) => `${at.toFixed(1)} ${line} ${clocks.map(({ name, time, start }) => `${name} ${time.toFixed(1)}${start === null ? "" : ` from ${start.toFixed(1)}`}`).join(", ")}`),
  ].join("\n");

const clockIn = ({ clocks }: Painted, kind: string): Clock | undefined => clocks.find(({ name }) => name === kind);

const firstMoved = (frames: Painted[], kind: string): Painted | undefined =>
  frames.find((frame) => {
    const clock = clockIn(frame, kind);
    return clock !== undefined && clock.time > STEP_MS + 1.5;
  });

const TWO_STEPS = 2 * STEP_MS + 1.5;

const TYPED = "Where are you going to now?";

const PLAIN = "<speed=0>Where to?";

describe("in Chromium, what a line starts moves one step on from its first frame, however long that frame took to draw (I-5178)", () => {
  test.each([
    ["resizes its box", "as it starts", TALL, TYPED, ["transition", "keyframes", "bend", "player"]],
    ["keeps its box's size", "as it starts", "", PLAIN, ["transition", "keyframes", "bend"]],
    ["keeps its box's size", "as it is first drawn", "", PLAIN, ["transition", "keyframes", "bend"]],
  ])("where a line that %s is slow %s", async (_, when, sizes, words, kinds) => {
    const { frames, starts } = await started(STORY(sizes, words), when);
    const seen = summed(frames, starts);
    for (const kind of kinds) {
      const first = firstMoved(frames, kind);
      expect(first, `${kind}: ${seen}`).toBeDefined();
      expect(clockIn(first!, kind)!.time, `${kind}: ${seen}`).toBeLessThan(TWO_STEPS);
      expect(first!.at, `${kind}: ${seen}`).toBe(firstMoved(frames, kinds[0]!)!.at);
    }
  }, 60_000);

  test("where the words wait for the box, they start as the box comes to rest", async () => {
    const { frames, starts } = await started(STORY(TALL, TYPED, ""), "as it starts");
    const seen = summed(frames, starts);
    const clocks = frames.flatMap((frame) => frame.clocks).filter(({ start }) => start !== null);
    const startOf = (kind: string) => clocks.find(({ name, start }) => name === kind && start! < frames.at(-1)!.at + MOTION_MS)!.start!;
    expect(starts, seen).toHaveLength(1);
    expect(Math.abs(starts[0]!.resize! - startOf("player") - MOTION_MS), seen).toBeLessThan(1);
    expect(Math.abs(startOf("letter") - starts[0]!.resize!), seen).toBeLessThan(1);
  }, 60_000);

  test.each(["as it starts", "as it is first drawn"])("where the words start with the line and it is slow %s", async (when) => {
    const { frames, starts } = await started(STORY("", TYPED, ""), when);
    const seen = summed(frames, starts);
    const first = firstMoved(frames, "transition")!;
    const letter = clockIn(first, "letter")!;
    expect(clockIn(first, "transition")!.time, seen).toBeLessThan(TWO_STEPS);
    expect(letter.time, seen).toBeLessThan(STEP_MS);
    expect(Math.abs(letter.start! - starts[0]!.resize!), seen).toBeLessThan(1);
  }, 60_000);

  test.each(["as it starts", "as it is first drawn"])("where the words were told before the line is drawn and it is slow %s, they keep the sound's time", async (when) => {
    const { frames, starts } = await started(STORY(STILL, TYPED, ""), when, HEARD_MS);
    const seen = summed(frames, starts);
    const clocks = frames.flatMap((frame) => frame.clocks).filter(({ start }) => start !== null);
    const letters = new Set(clocks.filter(({ name }) => name === "letter").map(({ origin }) => origin! - starts[0]!.resize! - HEARD_MS));
    expect(starts[0]!.own, seen).toBeUndefined();
    expect(clockIn(firstMoved(frames, "transition")!, "transition")!.time, seen).toBeLessThan(TWO_STEPS);
    expect(Math.max(...[...letters].map(Math.abs)), seen).toBeLessThan(1);
  }, 60_000);

  test.each([
    ["for a word that comes later keeps its time", 0.3],
    ["for a word that is due in that frame starts whole", 0.03],
  ])("where a line is slow as it starts, a picture that waits %s", async (_, wait) => {
    const { frames, starts } = await started(STORY(STILL, TYPED, "", `[[show portrait toby using fade over 0.3s after ${wait}s]]`), "as it starts");
    const seen = summed(frames, starts);
    const clocks = frames.flatMap((frame) => frame.clocks.map((clock) => ({ ...clock, at: frame.at })));
    const moved = clocks.find(({ name, time }) => name === "player" && time > 1)!;
    const shown = frames.filter(({ line }) => line === "TOBY");
    expect(moved.time, seen).toBeLessThan(STEP_MS + 1.5);
    if (wait * 1000 > SLOW_MS + 2 * STEP_MS) {
      expect(Math.abs(moved.start! - starts[0]!.line - wait * 1000), seen).toBeLessThan(1);
    } else {
      expect(moved.at, seen).toBe(shown.find(({ at }) => at > shown[0]!.at + SLOW_MS / 2)!.at);
    }
  }, 60_000);
});
