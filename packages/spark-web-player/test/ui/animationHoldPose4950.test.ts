// @vitest-environment node
import { build } from "esbuild";
import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const STEP_MS = 1000 / 60;

let browser: Browser;
let script: string;

beforeAll(async () => {
  const built = await build({
    stdin: {
      contents: `import AnimationHold from "./AnimationHold"; window.AnimationHold = AnimationHold;`,
      resolveDir: resolve(__dirname, "../../../spark-dom/src/classes"),
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "iife",
    logLevel: "silent",
  });
  script = built.outputFiles[0]!.text;
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

interface Run {
  held: { time: number; shown: number; ended: boolean; state: string };
  started: number;
  painted: { at: number; shown: number }[];
  ended: boolean;
}

type Way = "open" | "release" | "pause" | "finish" | "cancel";

const run = async (timing: KeyframeAnimationOptions, way: Way = "open", waits = 3): Promise<Run> => {
  const context = await browser.newContext();
  try {
    const page: Page = await context.newPage();
    await page.addScriptTag({ content: script });
    return await page.evaluate(
      async ({ timing, way, waits }) => {
        const frame = () => new Promise<number>((done) => requestAnimationFrame(done));
        const el = document.body.appendChild(document.createElement("div"));
        const shown = () => Number(getComputedStyle(el).opacity);
        el.style.opacity = "0";
        await frame();
        await frame();
        const hold = new (window as any).AnimationHold();
        const animation = el.animate([{ opacity: 0 }, { opacity: 1 }], { fill: "both", ...timing });
        let ended = false;
        hold.gate();
        hold.add(animation).then(
          () => (ended = true),
          () => {},
        );
        hold.pose();
        for (let i = 0; i < waits; i += 1) {
          await frame();
        }
        const held = { time: Number(animation.currentTime), shown: shown(), ended, state: animation.playState };
        const start = Number(document.timeline.currentTime) + 2 * (1000 / 60);
        if (way === "release") {
          hold.release();
        } else {
          hold.open(start);
        }
        if (way === "pause") {
          hold.pause();
          await frame();
          await frame();
          await frame();
          held.time = Number(animation.currentTime);
          held.state = animation.playState;
          hold.resume();
        }
        if (way === "finish" || way === "cancel") {
          animation[way]();
        }
        const painted: { at: number; shown: number }[] = [];
        const until = performance.now() + 400;
        while (performance.now() < until) {
          painted.push({ at: (await frame()) - start, shown: shown() });
        }
        return { held, started: Number(animation.startTime) - start, painted, ended };
      },
      { timing, way, waits },
    );
  } finally {
    await context.close();
  }
};

const LINEAR = { duration: 200, easing: "linear" };

describe("in Chromium, a motion that stands at its first step until its line starts (I-4950)", () => {
  test("shows one step, and goes on from it at the start it is given", async () => {
    const { held, started, painted, ended } = await run(LINEAR);
    expect(held.time).toBeCloseTo(STEP_MS, 1);
    expect(held.shown).toBeCloseTo(STEP_MS / 200, 2);
    expect(started).toBeCloseTo(-STEP_MS, 0);
    for (const [i, { shown }] of painted.entries()) {
      expect(shown).toBeGreaterThanOrEqual((painted[i - 1]?.shown ?? held.shown) - 0.001);
    }
    expect(ended).toBe(true);
  }, 60_000);

  test.each([1, 10, STEP_MS])("does not end while it stands, though it lasts %d ms", async (duration) => {
    const { held, ended } = await run({ duration, easing: "linear" });
    expect(held).toMatchObject({ ended: false, state: "paused" });
    expect(held.time).toBeLessThan(duration);
    expect(ended).toBe(true);
  }, 60_000);

  test("shows nothing before its delay is over, and keeps the whole of its delay", async () => {
    const { held, started, painted } = await run({ ...LINEAR, delay: 100 });
    expect(held).toMatchObject({ shown: 0, ended: false });
    expect(started).toBeCloseTo(-STEP_MS, 0);
    const first = painted.find(({ shown }) => shown > 0)!;
    expect(first.at).toBeGreaterThan(100 - STEP_MS);
    expect(first.at).toBeLessThan(100 + 3 * STEP_MS);
  }, 60_000);

  test("shows the first of its steps where it moves in steps", async () => {
    const { held, painted } = await run({ duration: 200, easing: "steps(4)" });
    expect(held).toMatchObject({ shown: 0, ended: false });
    expect(painted.find(({ shown }) => shown > 0)!.at).toBeGreaterThan(50 - 2 * STEP_MS);
    expect(painted.at(-1)!.shown).toBe(1);
  }, 60_000);

  test("stays at its step through a pause, and ends after it", async () => {
    const { held, ended } = await run(LINEAR, "pause");
    expect(held.time).toBeCloseTo(STEP_MS, 1);
    expect(held.state).toBe("paused");
    expect(ended).toBe(true);
  }, 60_000);

  test("goes on at once where what holds it lets go", async () => {
    const { painted, ended } = await run(LINEAR, "release");
    expect(painted[1]!.shown).toBeGreaterThan(STEP_MS / 200);
    expect(ended).toBe(true);
  }, 60_000);

  test.each([
    ["finish", 1],
    ["cancel", 0],
  ] as const)("is not started again after it is told to %s", async (way, shown) => {
    const { painted } = await run(LINEAR, way);
    expect(painted.map((each) => each.shown)).toEqual(painted.map(() => shown));
  }, 60_000);
});
