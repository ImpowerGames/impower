import { afterEach, describe, expect, test, vi } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { advanceTo, timeline, useTimedAnimations } from "./timedAnimation";

const script = (between: string[] = [], ending = false) =>
  [
    "define character.RAFFLES {",
    '  name = "RAFFLES"',
    "}",
    "",
    "store mood = 0",
    "",
    "replace layout main {",
    "  content #kind=dialogue {",
    "    text",
    "  }",
    "}",
    "",
    "scene start",
    "  [[open main]] RAFFLES: line one",
    "  RAFFLES: line two",
    ...(ending ? [] : [...between.map((line) => `  ${line}`), "  RAFFLES: line three", "  RAFFLES: line four"]),
    "end",
    "",
  ].join("\n");

const LOGIC = ["mood = mood + 1"];

let restore: (() => void) | undefined;

afterEach(() => {
  restore?.();
  restore = undefined;
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function holdDrawing(ui: unknown) {
  let done!: () => void;
  const drawn = new Promise<void>((resolve) => (done = resolve));
  const layer = { drawn: false, whenDrawn: () => drawn, overdue() {} };
  vi.spyOn(ui as any, "drawBatch").mockImplementationOnce(() => ({
    layers: [layer],
    pictures: new Map(),
    waits: new Set(),
    srcs: [],
    notes: new Set(),
    late: new Set(),
    overdue: new Set(),
    release: () => {},
  }));
  return () => {
    layer.drawn = true;
    done();
  };
}

async function play(source: string) {
  const h = createDOMHarness(source, 0, { compose: true, autoOpenAll: false });
  const steps: (string | undefined)[] = [];
  h.game.connection.outgoing.addListener("game/stepped", (msg: any) => steps.push(msg.params.beat));
  await h.ready;
  restore = useTimedAnimations(h);
  h.game.context.system.now = () => timeline.currentTime;
  h.game.module.ui.sweepReconcile();
  const letters = () => [...h.overlay.querySelectorAll<HTMLElement>(".content .textletter")];
  const text = () => letters().map((letter) => letter.textContent).join("");
  const whole = () => letters().length > 0 && letters().every((letter) => letter.style.opacity === "1");
  const settle = async () => {
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks(15);
      vi.advanceTimersByTime(0);
    }
  };
  const run = async (ms: number) => {
    const end = timeline.currentTime + ms;
    while (timeline.currentTime < end) {
      const from = timeline.currentTime;
      await advanceTo(Math.min(end, from + 10));
      h.ui.onUpdate({ elapsedTime: timeline.currentTime / 1000 } as never);
      h.game.update({ deltaMS: h.game.paused ? 0 : timeline.currentTime - from } as never);
      await settle();
    }
  };
  const step = async () => {
    h.game.step("over");
    await settle();
  };
  const pause = () => {
    h.ui.onPause();
    h.game.pause();
  };
  h.game.start();
  await settle();
  await run(2000);
  expect(text()).toContain("line one");
  return { h, text, whole, settle, run, step, steps, pause };
}

async function pausedBeforeLineTwo(
  source: string,
  drawing: "unstarted" | "none" | "finished" | "unfinished" = "none",
) {
  const page = await play(source);
  const finish = drawing === "finished" || drawing === "unfinished" ? holdDrawing(page.h.ui) : undefined;
  const received = vi.spyOn(page.h.ui as any, "receiveBatch");
  page.h.game.clickedToContinue();
  await page.settle();
  if (drawing !== "unstarted") {
    page.h.game.update({ deltaMS: 0 } as never);
    await page.settle();
  }
  expect(received).toHaveBeenCalledTimes(drawing === "unstarted" ? 0 : 1);
  if (finish) {
    await page.run(200);
  }
  page.pause();
  if (drawing === "finished") {
    finish!();
  }
  await page.settle();
  expect(page.text()).toContain("line one");
  return { ...page, finish };
}

describe("a debugger step while a pause holds the next line (#4930)", () => {
  test.each([
    ["not yet due, the next line directly after it", "none", []],
    ["not yet due, a logic line after it", "none", LOGIC],
    ["not yet sent to the page, the next line directly after it", "unstarted", []],
    ["not yet sent to the page, a logic line after it", "unstarted", LOGIC],
    ["due with its pictures drawn in the pause, the next line directly after it", "finished", []],
    ["due with its pictures drawn in the pause, a logic line after it", "finished", LOGIC],
  ] as const)("shows the whole held line on the first step: %s", async (_, drawing, between) => {
    const page = await pausedBeforeLineTwo(script([...between]), drawing);
    await page.step();
    expect(page.steps).toEqual(["none"]);
    expect(page.text()).toContain("line two");
    expect(page.whole()).toBe(true);
    for (let i = 0; i < 3 && page.steps.at(-1) !== "shown"; i += 1) {
      expect(page.text()).toContain("line two");
      await page.step();
    }
    expect(page.steps.at(-1)).toBe("shown");
    expect(page.text()).toContain("line three");
  });

  test("shows the held line once its pictures are drawn when they are not yet drawn at the step", async () => {
    const page = await pausedBeforeLineTwo(script(LOGIC), "unfinished");
    await page.step();
    expect(page.text()).toContain("line one");
    page.finish!();
    await page.settle();
    expect(page.text()).toContain("line two");
    expect(page.whole()).toBe(true);
  });

  test("completes a line the pause caught while it was typing", async () => {
    const page = await play(script(LOGIC));
    page.h.game.clickedToContinue();
    await page.settle();
    await page.run(90);
    page.pause();
    await page.settle();
    expect(page.text()).toContain("line two");
    expect(page.whole()).toBe(false);
    await page.step();
    expect(page.steps).toEqual(["none"]);
    expect(page.text()).toContain("line two");
    expect(page.whole()).toBe(true);
  });

  test("shows a held line that is the last of the story when the step ends the story", async () => {
    const page = await pausedBeforeLineTwo(script([], true));
    for (let i = 0; i < 3 && !page.h.game.ending; i += 1) {
      await page.step();
    }
    expect(page.h.game.ending).toBeTruthy();
    expect(page.text()).toContain("line two");
  });

  test("keeps the held line off the page during a pause with no step, and plays it on resume", async () => {
    const page = await pausedBeforeLineTwo(script());
    await page.run(1000);
    expect(page.text()).toContain("line one");
    page.h.game.unpause();
    page.h.ui.onUnpause();
    await page.run(60);
    expect(page.text()).toContain("line two");
    expect(page.whole()).toBe(false);
  });

  test("leaves the shown line up, and goes on from it with a click, when the player resumes after the step", async () => {
    const page = await pausedBeforeLineTwo(script(LOGIC));
    await page.step();
    page.h.game.unpause();
    page.h.ui.onUnpause();
    await page.run(1000);
    expect(page.text()).toContain("line two");
    expect(page.whole()).toBe(true);
    page.h.game.clickedToContinue();
    await page.run(1000);
    expect(page.text()).toContain("line three");
  });

  test("starts the sounds of a line whose words were still waiting to start only when the game resumes", async () => {
    const page = await play(
      [
        "define audio.theme {",
        '  src = "https://example.com/theme.wav"',
        "}",
        script(LOGIC).replace("RAFFLES: line two", "((play music theme)) RAFFLES: line two"),
      ].join("\n"),
    );
    const { audio, assets, ui } = page.h.game.module;
    vi.spyOn(assets, "prepareBeat").mockReturnValue(null as never);
    vi.spyOn(audio as any, "loadAllAudio").mockResolvedValue(undefined);
    const triggers = vi.spyOn(audio, "triggerAll");
    const batches = vi.spyOn(audio as any, "batch");
    const music = () =>
      batches.mock.calls.filter(([channel, updates]: any[]) => channel === "music" && updates.some((update: any) => update.control === "start")).length;
    const started = () => triggers.mock.calls.filter(([ids]) => ids.length > 0).length;
    let startWords!: (at: number | null) => void;
    const begin = ui.beginBeat.bind(ui);
    vi.spyOn(ui, "beginBeat").mockImplementationOnce((...beat) => {
      void begin(...beat);
      return new Promise((resolve) => (startWords = resolve));
    });
    page.h.game.clickedToContinue();
    await page.settle();
    page.h.game.update({ deltaMS: 0 } as never);
    await page.settle();
    expect(startWords).toBeDefined();
    page.pause();
    await page.settle();
    await page.step();
    startWords(null);
    await page.settle();
    expect(page.text()).toContain("line two");
    expect(page.whole()).toBe(true);
    expect(started()).toBe(0);
    expect(music()).toBe(0);
    const stops = vi.spyOn(audio, "stopChannel");
    page.h.game.unpause();
    page.h.ui.onUnpause();
    await page.run(200);
    expect(started()).toBe(1);
    expect(music()).toBe(1);
    expect(stops.mock.calls.map(([channel]) => channel)).toEqual(["typewriter"]);
    expect(stops.mock.invocationCallOrder[0]).toBeGreaterThan(triggers.mock.invocationCallOrder.at(-1)!);
    expect(page.text()).toContain("line two");
    expect(page.whole()).toBe(true);
  });

  test("shows each part of a held line that a break splits, one step at a time", async () => {
    const page = await pausedBeforeLineTwo(script(LOGIC).replace("RAFFLES: line two", "RAFFLES: line two > second half"));
    await page.step();
    expect(page.steps.at(-1)).toBe("none");
    expect(page.text()).toContain("line two");
    await page.step();
    expect(page.steps.at(-1)).toBe("shown");
    expect(page.text()).toContain("second half");
    expect(page.whole()).toBe(true);
  });
});
