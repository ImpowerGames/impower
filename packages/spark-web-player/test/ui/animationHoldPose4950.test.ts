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
          hold.open(start, true);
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

  test.each(["after the pause", "during it"] as const)("goes on from its step after a pause, where it was given its own start and its line starts %s", async (starts) => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.addScriptTag({ content: script });
      const seen = await page.evaluate(async (starts) => {
        const now = () => Number(document.timeline.currentTime);
        const frame = () => new Promise<number>((done) => requestAnimationFrame(done));
        const frames = async (count: number) => {
          for (let i = 0; i < count; i += 1) {
            await frame();
          }
        };
        const el = document.body.appendChild(document.createElement("div"));
        await frames(2);
        const hold = new (window as any).AnimationHold();
        const animation = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: "both" });
        animation.startTime = now();
        hold.gate();
        void hold.add(animation, true);
        hold.pose();
        const stood = Number(animation.currentTime);
        hold.pause(now());
        await frames(30);
        if (starts === "during it") {
          hold.open(now());
        }
        const paused = Number(animation.currentTime);
        hold.resume(now());
        if (starts === "after the pause") {
          hold.open(now());
        }
        await frames(1);
        const next = Number(animation.currentTime);
        await frames(4);
        return { stood, paused, next, later: Number(animation.currentTime) };
      }, starts);
      expect(seen.stood).toBeCloseTo(STEP_MS, 1);
      expect(seen.paused).toBeCloseTo(STEP_MS, 1);
      expect(seen.next).toBeLessThan(4 * STEP_MS);
      expect(seen.later).toBeGreaterThan(3 * STEP_MS);
    } finally {
      await context.close();
    }
  }, 60_000);

  test.each([
    ["with no pause", 90],
    ["with no pause", 250],
    ["after a pause that comes once it is let go", 90],
    ["after a pause that comes once it is let go", 250],
    ["after a pause that comes before it is let go", 90],
    ["after a pause that comes before it is let go", 250],
  ] as const)("waits out the time to its line's start, %s, %d ms ahead", async (pauses, ahead) => {
    const page = await browser.newPage();
    try {
      await page.addScriptTag({ content: script });
      const seen = await page.evaluate(async ({ pauses, ahead }) => {
        const now = () => Number(document.timeline.currentTime);
        const frame = () => new Promise<number>((done) => requestAnimationFrame(done));
        const el = document.body.appendChild(document.createElement("div"));
        await frame();
        await frame();
        const hold = new (window as any).AnimationHold();
        const animation = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: "both" });
        hold.gate();
        void hold.add(animation);
        hold.pose();
        const paused = now();
        if (pauses === "after a pause that comes before it is let go") {
          hold.pause(paused);
        }
        hold.open(paused + ahead, true);
        if (pauses !== "with no pause") {
          hold.pause(paused);
          for (let i = 0; i < 12; i += 1) {
            await frame();
          }
        }
        const stood = Number(animation.currentTime);
        const resumed = now();
        hold.resume(resumed);
        const early: number[] = [];
        while (now() < resumed + ahead + 100) {
          if (now() < resumed + ahead) {
            early.push(Number(animation.currentTime));
          }
          await frame();
        }
        return { stood, early, start: Number(animation.startTime) - resumed };
      }, { pauses, ahead });
      expect(seen.stood).toBeCloseTo(STEP_MS, 1);
      expect(seen.early.length).toBeGreaterThan(2);
      for (const time of seen.early) {
        expect(time).toBeCloseTo(STEP_MS, 1);
      }
      expect(seen.start).toBeCloseTo(ahead - STEP_MS, 0);
    } finally {
      await page.close();
    }
  }, 60_000);

  test.each([
    [{ duration: 300 }, 0.5, 10, 10],
    [{ duration: 300 }, 0.5, 0, STEP_MS / 2],
    [{ duration: 0.005 }, 1, 0, 0],
  ])("never stands further back than it was: %o at %d times its speed, from %d ms", async (timing, rate, from, stands) => {
    const page = await browser.newPage();
    try {
      await page.addScriptTag({ content: script });
      const time = await page.evaluate(
        async ({ timing, rate, from }) => {
          const animation = document.body.animate([{ opacity: 0 }, { opacity: 1 }], timing);
          animation.playbackRate = rate;
          animation.currentTime = from;
          const hold = new (window as any).AnimationHold();
          hold.gate();
          void hold.add(animation);
          hold.pose();
          const posed = Number(animation.currentTime);
          hold.open(Number(document.timeline.currentTime));
          return [posed, Number(animation.currentTime)];
        },
        { timing, rate, from },
      );
      expect(time[0]).toBeCloseTo(stands, 2);
      expect(time[1]).toBeCloseTo(stands, 2);
    } finally {
      await page.close();
    }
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

test.each([
  ["", 0],
  [" and has a delay that ends within that step", 8],
])("in Chromium, a change of no length that is due%s shows with the first step of the motions due with it (I-4942, I-4950)", async (_, delay) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.addScriptTag({ content: script });
    const { held, after } = await page.evaluate(async (delay) => {
      const frame = () => new Promise<number>((done) => requestAnimationFrame(done));
      const timings = [{ duration: 300 }, { duration: 0, delay }];
      const els = timings.map(() => document.body.appendChild(document.createElement("div")));
      const shown = () => els.map((el) => Number(getComputedStyle(el).opacity));
      await frame();
      await frame();
      const until = performance.now() + 5;
      while (performance.now() < until);
      const due = performance.now();
      const hold = new (window as any).AnimationHold();
      hold.gate();
      els.forEach((el, i) => {
        const animation = el.animate([{ opacity: 0 }, { opacity: 1 }], { fill: "both", easing: "linear", ...timings[i] });
        animation.startTime = due;
        hold.add(animation, true).catch(() => {});
      });
      hold.pose();
      const held = shown();
      await frame();
      hold.open(Number(document.timeline.currentTime));
      const after: number[][] = [];
      for (let i = 0; i < 4; i += 1) {
        await frame();
        after.push(shown());
      }
      return { held, after };
    }, delay);
    expect(held[0]).toBeCloseTo(STEP_MS / 300, 2);
    expect(held[1]).toBe(1);
    expect(after.map(([, swapped]) => swapped)).toEqual([1, 1, 1, 1]);
  } finally {
    await context.close();
  }
}, 60_000);

test("in Chromium, a change of no length shows in a line applied while the game is paused, and ends once the game goes on (I-4950)", async () => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.addScriptTag({ content: script });
    const { paused, resumed } = await page.evaluate(async () => {
      const frame = () => new Promise<number>((done) => requestAnimationFrame(done));
      const el = document.body.appendChild(document.createElement("div"));
      await frame();
      await frame();
      const hold = new (window as any).AnimationHold();
      hold.pause(Number(document.timeline.currentTime));
      hold.gate();
      const animation = el.animate([{ opacity: 0 }, { opacity: 1 }], { fill: "both", duration: 0, delay: 8 });
      let ended = false;
      animation.finished.then(() => (ended = true));
      hold.add(animation).catch(() => {});
      hold.pose();
      hold.open(Number(document.timeline.currentTime));
      const look = () => ({ shown: Number(getComputedStyle(el).opacity), ended });
      await frame();
      await frame();
      const paused = look();
      hold.resume(Number(document.timeline.currentTime));
      for (let i = 0; i < 4; i += 1) {
        await frame();
      }
      return { paused, resumed: look() };
    });
    expect(paused).toEqual({ shown: 1, ended: false });
    expect(resumed).toEqual({ shown: 1, ended: true });
  } finally {
    await context.close();
  }
}, 60_000);

test.each([
  ["due now", 2, 0, true],
  ["due a little later", 0.5, 5, false],
])("in Chromium, a motion %s that plays at %d times the speed is told apart by the page's time (I-4950)", async (_, rate, later, takesStep) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.addScriptTag({ content: script });
    const time = await page.evaluate(
      async ({ rate, later }) => {
        const frame = () => new Promise<number>((done) => requestAnimationFrame(done));
        const el = document.body.appendChild(document.createElement("div"));
        await frame();
        await frame();
        const until = performance.now() + 5;
        while (performance.now() < until);
        const hold = new (window as any).AnimationHold();
        hold.gate();
        const animation = el.animate([{ opacity: 0 }, { opacity: 1 }], { fill: "both", duration: 300 });
        animation.playbackRate = rate;
        animation.startTime = performance.now() + later;
        hold.add(animation, true).catch(() => {});
        hold.pose();
        return Number(animation.currentTime);
      },
      { rate, later },
    );
    expect(time > 0).toBe(takesStep);
  } finally {
    await context.close();
  }
}, 60_000);
