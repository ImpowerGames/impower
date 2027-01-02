// @vitest-environment node
import { describe, expect, test } from "vitest";
import { BEFORE, boot, fadedAt, FADES, LONG, onPage, openWordsPage, play, resizedAt, SOURCE, tell, typedAt, wholeOf } from "./harness/wordsWaitBrowser";
import type { Fault, Followed, Pause } from "./harness/wordsWaitPage";

openWordsPage();

const FRAME_MS = 1000 / 60;

const BUSY: [string, Partial<Pause>][] = [
  ["starts right after the page was busy for 500 ms", { busyBefore: 500 }],
  ["starts right after the page was busy for 1200 ms", { busyBefore: 1200 }],
  ["ends right after the page was busy for 500 ms", { busyAfter: 500 }],
  ["ends right after the page was busy for 1200 ms", { busyAfter: 1200 }],
  ["starts right after the page was busy for 500 ms in a task of its own", { busyBefore: 500, busyInOwnTask: true }],
  ["ends right after the page was busy for 500 ms in a task of its own", { busyAfter: 500, busyInOwnTask: true }],
];

const follow = (source: string, latency: number, places: string, pause?: Pause, drawings: Record<string, string> = {}) =>
  onPage(async (page) => {
    await boot(page, source, latency, {}, drawings);
    return page.evaluate(([places, pause]) => (window as any).wordsProbe.follow(places, 5000, pause), [places, pause] as const) as Promise<Followed>;
  });

describe("in Chromium, a held motion goes on from where it stood (I-4525)", () => {
  test.each([
    [0, 0],
    [0, 200],
    [0, 350],
    [200, 0],
    [350, 350],
  ])("one frame at a time, where the page was busy for %i ms before the pause and %i ms before it ended", async (before, after) => {
    const { held, frames } = (await onPage((page) => page.evaluate(([before, after]) => (window as any).wordsProbe.heldMotion(before, after), [before, after] as const))) as { held: number; frames: number[] };
    const told = `${held}: ${frames.join(" ")}`;
    expect(held, told).toBeGreaterThan(before);
    frames.forEach((moved, i) => {
      expect(moved, told).toBeGreaterThanOrEqual((frames[i - 1] ?? 0) - 1);
      expect(moved, told).toBeLessThan((i + 3) * FRAME_MS);
    });
    expect(frames.at(-1), told).toBeGreaterThan(2 * FRAME_MS);
  }, 120_000);
});

describe("in Chromium, a line's letters stay with their sounds around a pause (I-4525)", () => {
  const NEAR_MS = 34;

  const WORDS = "Look there.";

  const letters = async (latency: number, pause?: Pause) => {
    const { seen, told, start, held } = await follow(SOURCE({ line: `MIA: ${WORDS}` }), latency, ".said", pause);
    const frames = seen.map(({ at, ran, places }) => ({ stamp: at, ran, at: Math.max(at, ...held.filter((change) => change <= ran)), words: places.at(-1)!.words }));
    const tale = `held ${held.map(Math.round).join("-")} | ${frames.map(({ stamp, ran, words }) => `${Math.round(stamp)}/${Math.round(ran)}:${words}`).join(" ")}`;
    const sounds = told.filter(({ method, params }) => method === "audio/batch" && params.updates.some((update: any) => update.control === "start"));
    expect(sounds, tale).toHaveLength(1);
    const cleared = frames.findIndex(({ words }) => words < wholeOf(BEFORE));
    const at = Array.from({ length: wholeOf(WORDS) }, (_, k) => frames.find(({ words }, i) => i >= cleared && words > k)?.at ?? NaN);
    const paused = frames.findIndex(({ ran }) => ran >= (held[0] ?? Infinity));
    expect(sounds[0]!.at - start, tale).toBeLessThan(held[0] ?? Infinity);
    return { at, sound: sounds[0]!.params.time + latency - start, held, around: [frames[paused - 1]?.at ?? NaN, frames[paused]?.at ?? NaN] as const, tale };
  };

  describe.each([
    [0, 120],
    [250, 360],
    [250, 120],
  ])("with %i ms of sound delay, %i ms after the click", (latency, at) => {
    let unpaused: ReturnType<typeof letters> | undefined;

    test.each([["is short", {}] as [string, Partial<Pause>], ...BUSY])("where a pause %s", async (_, busy) => {
      const calm = await (unpaused ??= letters(latency));
      const { at: seen, sound, held, around, tale } = await letters(latency, { at, ms: 300, ...busy });
      const [from, to] = held as [number, number];
      const [before, first] = around;
      const apart = seen.map((shown, k) => {
        const due = sound + calm.at[k]! - calm.sound;
        const missed = due > before - FRAME_MS && due < from + FRAME_MS && shown >= from && shown < to;
        return Math.round(shown - (missed ? Math.max(due, first) : due > from && shown >= from ? due + to - from : due));
      });
      expect(Math.max(...apart.map(Math.abs)), `${apart} ${tale}`).toBeLessThanOrEqual(NEAR_MS);
    }, 120_000);
  });
});

describe("in Chromium, a box's size and its bending picture go on together after a pause (I-4816)", () => {
  const SOURCE_OF_BENDS = `override config.ui {
  layouts_initial = { }
}

define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.9
  }
}

replace layout main {
}

replace layout textbox {
  box {
    shape { image }
    slot { dialogue | action }
  }
}

replace layout dialogue {
  content.said #kind=dialogue #clear { text }
}

replace layout action {
  content.told #kind=action #clear { text }
}

define style.box {
  position = "absolute"
  left = "0"
  top = "0"
  width = "300px"
  height = "80px"
}

override style.textbox {
  (>> shape) {
    position = "absolute"
    left = "0"
    top = "0"
    width = "100px"
    height = "80px"
    image = "ui_box:shape.speech"
  }
  (@showing(dialogue)) { (>> shape) { image = "ui_box:shape.action" } }
}

override style.dialogue {
  (>> said) {
    position = "static"
    width = "280px"
    height = "40px"
    transition = "width 0.8s linear"
    (@initial) { width = "80px" }
  }
}

scene start
  ${BEFORE}
  SAM: Look at that.
end
`;

  const UI_BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${[
    ["speech default", "M0,0 L100,0 L100,100 L0,100Z"],
    ["action", "M30,0 L70,0 L70,100 L30,100Z"],
  ]
    .map(([name, d]) => `<g data-name="shape.${name}"><path data-name="shape" d="${d}" fill="#204060"/></g>`)
    .join("")}</svg>`;

  test.each([
    ["is short", {}],
    ["starts right after the page was busy for 300 ms", { busyBefore: 300 }],
    ["ends right after the page was busy for 300 ms", { busyAfter: 300 }],
  ] as [string, Partial<Pause>][])("where the pause %s", async (_, busy) => {
    const { seen, held } = await follow(SOURCE_OF_BENDS, 0, ".said", { at: 250, ms: 300, ...busy }, { ui_box: UI_BOX });
    const [from, to] = held as [number, number];
    const whole = seen.at(-1)!.places[0]!.width;
    const apart = (after: number, before: number) =>
      seen.flatMap(({ at, places, bends }) => {
        const left = 800 * ((whole - (places[0]?.width ?? 0)) / (whole * (1 - 80 / 280)));
        return at > after && at < before && bends > 0 && bends < 880 && left > 20 ? [Math.round(bends - left)] : [];
      });
    const [earlier, later] = [apart(0, from - (busy.busyBefore ?? 0)), apart(to + 2 * FRAME_MS, Infinity)];
    const told = `held ${held.map(Math.round).join("-")} apart ${earlier} then ${later} | ${seen.map(({ at, places, bends }) => `${Math.round(at)}:${places[0]?.width.toFixed(0)}/${bends.toFixed(0)}`).join(" ")}`;
    expect(earlier.length, told).toBeGreaterThan(2);
    expect(later.length, told).toBeGreaterThan(5);
    expect(Math.max(...later) - Math.min(...later), told).toBeLessThanOrEqual(34);
    expect(Math.abs(later[0]! - earlier.at(-1)!), told).toBeLessThanOrEqual(34);
  }, 120_000);
});

describe("in Chromium, a pause just before a line's motion starts moves the box and the words by the same time (I-4806)", () => {
  const settles = async (waits: string, fault: Fault) => {
    for (let run = 0; run < 3; run += 1) {
      const played = await play({ typewriter: `letter_pause = 0 start_after = "${waits}"`, line: FADES + LONG }, { ms: 2500, whole: wholeOf(LONG), fault });
      const told = tell(played);
      const settled = (waits === "resize" ? resizedAt : fadedAt)(played);
      expect(played.seen[settled]!.at, told).toBeGreaterThan(waits === "resize" ? 500 : 800);
      expect(typedAt(played) - settled, told).toBeGreaterThanOrEqual(0);
      expect(typedAt(played) - settled, told).toBeLessThanOrEqual(2);
    }
  };

  test.each([
    ["resize", 20],
    ["resize", 30],
    ["resize", 40],
    ["motion", 20],
    ["motion", 30],
  ])("with start_after = \"%s\", paused %i ms after the page was asked", (waits, pauseAfter) => settles(waits, { pauseAfter }), 120_000);

  test.each(["resize", "motion"])(
    "with start_after = \"%s\", paused late in the frame that starts the motion, before the page starts it (I-5035)",
    (waits) => settles(waits, { pauseInFrame: 8 }),
    120_000,
  );
});
