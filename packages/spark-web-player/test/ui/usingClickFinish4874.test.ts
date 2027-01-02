import { Coordinator } from "@impower/spark-engine/src/game/core/classes/Coordinator";
import { EndLeaveMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/EndLeaveMessage";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { animations, TimedAnimation, TimedEffect, timeline } from "./timedAnimation";

const SOURCE = `override config.ui {
  layouts_initial = { }
}

replace layout main {
  content #kind=action #clear { text }
}

layout menu {
  slot { home | settings }
}

layout home {
  text "Home"
}

layout settings {
  text "Settings"
}

layout notes {
  text "Notes"
}
`;

const FRAME = 20;

const typed = [..."A typed line."].map((text, i) => ({ text, after: i * 0.05 }));

let previous: { Animation: unknown; KeyframeEffect: unknown; getComputedStyle: unknown; timeline: unknown };

beforeEach(() => {
  const g = globalThis as any;
  previous = { Animation: g.Animation, KeyframeEffect: g.KeyframeEffect, getComputedStyle: g.getComputedStyle, timeline: (document as any).timeline };
});

afterEach(() => {
  const g = globalThis as any;
  g.Animation = previous.Animation;
  g.KeyframeEffect = previous.KeyframeEffect;
  g.getComputedStyle = previous.getComputedStyle;
  Object.defineProperty(document, "timeline", { configurable: true, value: previous.timeline });
});

async function setup(open: string[]) {
  const h = createDOMHarness(SOURCE, 0, { reactive: true, compose: true, autoOpenAll: false });
  await h.ready;
  h.game.module.ui.sweepReconcile();
  await flushMicrotasks(30);
  h.game.context.system.previewing = undefined;
  timeline.currentTime = 0;
  animations.length = 0;
  (globalThis as any).Animation = TimedAnimation;
  (globalThis as any).KeyframeEffect = TimedEffect;
  const view = h.overlay.ownerDocument.defaultView!;
  (globalThis as any).getComputedStyle = view.getComputedStyle.bind(view);
  Object.defineProperty(document, "timeline", { configurable: true, value: timeline });
  h.ui.morphs?.configure({ requestFrame: () => 0, cancelFrame: () => {} });
  for (const name of ["main", ...open]) {
    await h.game.module.ui.openLayout(name, undefined, true);
  }
  await pump(h);
  return h;
}

async function pump(h: Awaited<ReturnType<typeof createDOMHarness>>, c?: Coordinator<any>) {
  for (let i = 0; i < 20; i += 1) {
    await flushMicrotasks(10);
    (c as any)?._onTick?.(0);
    (h.ui as any).flushPendingBatch();
  }
  await flushMicrotasks(30);
}

const at = (time: number) => {
  timeline.currentTime = time;
  animations.forEach((a) => a.update());
};

const click = (c: Coordinator<any>) => {
  c.onMessage({ jsonrpc: "2.0", method: "event", params: { type: "pointerdown", button: 0 } } as any);
  c.shouldContinue();
};

const pulses = (h: Awaited<ReturnType<typeof setup>>) => {
  const screen = h.overlay.querySelector(".screen")!;
  expect(screen).not.toBeNull();
  return animations.filter((a) => a.effect.target === screen);
};

const states = (h: Awaited<ReturnType<typeof setup>>) => pulses(h).map(({ playState }) => playState);

const play = async (h: Awaited<ReturnType<typeof setup>>, layout: object[], image: object[] = []) => {
  const c = new Coordinator(h.game, {
    end: 1,
    text: { action: typed },
    layout,
    ...(image.length > 0 ? { image: { backdrop: image } } : {}),
  } as any);
  await pump(h, c);
  expect(c.shouldContinue()).toBe(0);
  return c;
};

const begun = async (h: Awaited<ReturnType<typeof setup>>, count: number) => {
  at(FRAME);
  await vi.waitFor(() => expect(states(h)).toEqual(Array(count).fill("running")));
};

const using = { using: "screenfade", over: 2 };

describe("one click while a line types ends what its `using` plays on an element that stays (#4874)", () => {
  test.each([
    ["an open", [], [{ control: "open", name: "notes", ...using }]],
    ["a close", ["notes"], [{ control: "close", name: "notes", ...using }]],
    ["an open that replaces a layout", ["menu"], [{ control: "open", name: "menu", to: ["settings"], ...using }]],
    [
      "a close and an open on one line",
      ["notes"],
      [
        { control: "close", name: "notes", ...using },
        { control: "open", name: "menu", ...using },
      ],
    ],
  ])("%s", async (_, open, layout) => {
    const h = await setup(open);
    const c = await play(h, layout);
    await begun(h, layout.length);
    at(250);
    click(c);
    await pump(h);
    const letters = [...h.overlay.querySelectorAll(".content[data-kind=action] .textletter")] as HTMLElement[];
    expect(letters.length).toBe(typed.length);
    expect(pulses(h)).toHaveLength(layout.length);
    expect(states(h)).not.toContain("running");
  });

  test.each([
    ["a click", (_h: Awaited<ReturnType<typeof setup>>, c: Coordinator<any>) => click(c)],
    ["a cut-short leave", (h: Awaited<ReturnType<typeof setup>>) => h.ui.onReceiveNotification(EndLeaveMessage.type.notification({}) as never)],
  ])("%s before the first frame of the effect has been drawn ends it for good", async (_, end) => {
    const h = await setup(["notes"]);
    Object.assign(h.overlay.ownerDocument.defaultView!, { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} });
    const c = await play(h, [{ control: "close", name: "notes", ...using }]);
    const [effect] = pulses(h);
    expect(effect!.playState).toBe("paused");
    end(h, c);
    await pump(h);
    expect(effect!.playState).not.toMatch(/running|paused/);
    at(FRAME);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(effect!.playState).not.toMatch(/running|paused/);
  });

  test.each([
    ["while both play", 2, 250, ["running", "running"]],
    ["after the later one has ended by itself", 0.5, 1000, ["running"]],
  ])("a click that cuts a leave short ends both effects on one element, %s", async (_, over, time, before) => {
    const h = await setup(["notes"]);
    await play(h, [
      { control: "close", name: "notes", ...using },
      { control: "open", name: "menu", ...using, over },
    ]);
    const both = pulses(h);
    expect(both).toHaveLength(2);
    await begun(h, 2);
    at(time);
    await pump(h);
    expect(both.map(({ playState }) => playState).filter((state) => state === "running")).toEqual(before);
    h.ui.onReceiveNotification(EndLeaveMessage.type.notification({}) as never);
    await pump(h);
    expect(both.map(({ playState }) => playState)).not.toContain("running");
  });

  test.each(["show", "hide", "animate"])("a picture line with `%s`", async (control) => {
    const h = await setup([]);
    await play(h, [], [{ control: "show", assets: ["square"] }]);
    const c = await play(h, [], [{ control, assets: control === "hide" ? [] : ["circle"], ...using }]);
    const before = pulses(h);
    expect(states(h)).toEqual(["running"]);
    at(250);
    click(c);
    await pump(h);
    expect(before.map(({ playState }) => playState)).not.toContain("running");
    expect(states(h)).not.toContain("running");
  });

  test.each([
    ["a picture line with its own pulse ends both", [{ control: "show", assets: ["circle"], ...using }]],
    ["a plain picture line ends it", [{ control: "show", assets: ["circle"] }]],
    ["a line of words ends it", []],
  ])("a picture line that is left goes on pulsing, and a click on %s", async (_, image) => {
    const h = await setup([]);
    await play(h, [], [{ control: "show", assets: ["square"], ...using }]);
    at(250);
    const c = await play(h, [], image);
    await vi.waitFor(() => {
      at(timeline.currentTime + 1);
      expect(states(h).filter((state) => state === "running")).toHaveLength(image.some((event) => "using" in event) ? 2 : 1);
    });
    at(500);
    click(c);
    await pump(h);
    expect(states(h)).not.toContain("running");
  });
});
