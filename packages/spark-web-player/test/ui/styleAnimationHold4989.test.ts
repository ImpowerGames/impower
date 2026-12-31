// @vitest-environment node
import { build } from "esbuild";
import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const STEP_MS = 1000 / 60;

let browser: Browser;
let holdScript: string;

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
  holdScript = built.outputFiles[0]!.text;
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

const SHEET = `@keyframes slide { from { translate: 0px } to { translate: 180px } }
#one { opacity: 1; transition: opacity 300ms linear }
#one.on { opacity: 0 }
#two.on { animation: slide 300ms linear both }
#two.on.endless { animation-iteration-count: infinite }
#two.stop { animation-play-state: paused }`;

const onHold = async <T,>(run: (page: Page) => Promise<T>): Promise<T> => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.setContent(`<style>${SHEET}</style><div id="one"></div><div id="two"></div>`);
    await page.addScriptTag({ content: holdScript });
    await page.evaluate(() => {
      const frames = async (count: number) => {
        for (let i = 0; i < count; i += 1) {
          await new Promise((done) => requestAnimationFrame(done));
        }
      };
      const [one, two] = ["one", "two"].map((id) => document.getElementById(id)!) as [HTMLElement, HTMLElement];
      const hold = new (window as any).AnimationHold();
      Object.assign(window, {
        rig: {
          one,
          two,
          hold,
          frames,
          now: () => Number(document.timeline.currentTime),
          slide: () => two.getAnimations()[0]!,
          fade: () => one.getAnimations()[0]!,
          line: (write: () => void) => {
            hold.gate();
            write();
            hold.pose(document.body);
          },
        },
      });
    });
    return await run(page);
  } finally {
    await context.close();
  }
};

describe("in Chromium, an animation a style starts while a line is held (I-4989)", () => {
  test("stands one step in with a fade, and both go on from there together", async () => {
    const seen = await onHold((page) =>
      page.evaluate(async () => {
        const { one, two, hold, frames, now, slide, fade, line } = (window as any).rig;
        await frames(2);
        line(() => [one, two].forEach((el) => el.classList.add("on")));
        await frames(3);
        const held = [Number(fade().currentTime), Number(slide().currentTime)];
        hold.open(now(), true);
        await frames(4);
        return { held, later: [Number(fade().currentTime), Number(slide().currentTime)], state: slide().playState, rate: slide().playbackRate };
      }),
    );
    expect(seen.held[0]).toBeCloseTo(STEP_MS, 1);
    expect(seen.held[1]).toBeCloseTo(STEP_MS, 1);
    expect(seen.later[0]).toBeGreaterThan(3 * STEP_MS);
    expect(seen.later[1]).toBeCloseTo(seen.later[0]!, 1);
    expect(seen).toMatchObject({ state: "running", rate: 1 });
  }, 60_000);

  test("still stops and goes on where its style tells it to", async () => {
    const seen = await onHold((page) =>
      page.evaluate(async () => {
        const { two, hold, frames, now, slide, line } = (window as any).rig;
        await frames(2);
        line(() => two.classList.add("on", "endless"));
        hold.open(now(), true);
        await frames(3);
        line(() => two.classList.add("stop"));
        hold.open(now(), true);
        await frames(2);
        const stopped = Number(slide().currentTime);
        await frames(5);
        const later = Number(slide().currentTime);
        line(() => two.classList.remove("stop"));
        const held = Number(slide().currentTime);
        await frames(3);
        const stood = Number(slide().currentTime);
        hold.open(now(), true);
        await frames(4);
        return { stopped, later, held, stood, moved: Number(slide().currentTime) };
      }),
    );
    expect(seen.stopped).toBeGreaterThan(0);
    expect(seen.later).toBe(seen.stopped);
    expect(seen.stood).toBe(seen.held);
    expect(seen.moved).toBeGreaterThan(seen.stood + STEP_MS);
  }, 60_000);

  test("stays paused by its style through a pause of the game", async () => {
    const seen = await onHold((page) =>
      page.evaluate(async () => {
        const { two, hold, frames, now, slide, line } = (window as any).rig;
        await frames(2);
        line(() => two.classList.add("on"));
        hold.open(now(), true);
        await frames(3);
        hold.pause(now());
        two.classList.add("stop");
        await frames(2);
        const stood = Number(slide().currentTime);
        hold.resume(now());
        await frames(3);
        const stopped = [slide().playState, Number(slide().currentTime)];
        two.classList.remove("stop");
        await frames(4);
        return { stood, stopped, moved: Number(slide().currentTime) };
      }),
    );
    expect(seen.stopped).toEqual(["paused", seen.stood]);
    expect(seen.moved).toBeGreaterThan(seen.stood + STEP_MS);
  }, 60_000);

  test("is left alone where an earlier line started it", async () => {
    const times = await onHold((page) =>
      page.evaluate(async () => {
        const { one, two, frames, now, slide, line } = (window as any).rig;
        await frames(2);
        two.classList.add("on", "endless");
        await frames(4);
        const start = Number(slide().startTime);
        line(() => one.classList.add("on"));
        await frames(4);
        return { same: Number(slide().startTime) === start, ran: Number(slide().currentTime) - (now() - start) };
      }),
    );
    expect(times.same).toBe(true);
    expect(times.ran).toBeCloseTo(0, 3);
  }, 60_000);

  test("stands through a pause of the game with the line's fade, and goes on with it", async () => {
    const seen = await onHold((page) =>
      page.evaluate(async () => {
        const { one, two, hold, frames, now, slide, fade, line } = (window as any).rig;
        const times = () => [Number(fade().currentTime), Number(slide().currentTime)];
        await frames(2);
        line(() => [one, two].forEach((el) => el.classList.add("on")));
        hold.open(now(), true);
        await frames(3);
        hold.pause(now());
        const paused = times();
        await frames(10);
        const stood = times();
        hold.resume(now());
        await frames(3);
        return { paused, stood, later: times() };
      }),
    );
    expect(seen.stood).toEqual(seen.paused);
    expect(seen.paused[1]).toBeCloseTo(seen.paused[0]!, 1);
    expect(seen.later[0]).toBeGreaterThan(seen.paused[0]! + STEP_MS);
    expect(seen.later[1]).toBeCloseTo(seen.later[0]!, 1);
  }, 60_000);

  test("can be ended by an arrival that takes it over while it stands", async () => {
    const seen = await onHold((page) =>
      page.evaluate(async () => {
        const { two, hold, frames, now, slide, line } = (window as any).rig;
        await frames(2);
        line(() => two.classList.add("on"));
        let ended = false;
        void hold.add(slide()).then(() => (ended = true));
        const taken = [Number(slide().currentTime), slide().playbackRate, slide().playState];
        hold.finish(slide());
        hold.open(now(), true);
        await frames(2);
        return { taken, ended, shown: getComputedStyle(two).translate };
      }),
    );
    expect(seen.taken[0]).toBeCloseTo(STEP_MS, 1);
    expect(seen.taken.slice(1)).toEqual([0, "running"]);
    expect(seen).toMatchObject({ ended: true, shown: "180px" });
  }, 60_000);
});
