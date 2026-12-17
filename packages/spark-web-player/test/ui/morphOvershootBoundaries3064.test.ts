import { afterEach, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { MorphTimeline, morphRandom } from "@impower/sparkdown/src/morph/timeline";
import type { MorphTiming } from "@impower/sparkdown/src/morph/types";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const face = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">' +
  '<g data-name="mouth.smile default"><path data-name="lip" d="M10,50 C30,80 70,80 90,50 C70,60 30,60 10,50Z" fill="#a33"/></g>' +
  '<g data-name="mouth.frown"><path data-name="lip" d="M10,60 C30,30 70,30 90,60 C70,50 30,50 10,60Z" fill="#a33"/></g></svg>';
const files = [{ uri: "inmemory:///mia.svg", type: "image", name: "mia", ext: "svg", data: face }];

let restoreLayout: (() => void) | undefined;
afterEach(() => {
  restoreLayout?.();
  restoreLayout = undefined;
});

async function start(easing: string, options: { appear?: boolean; poses?: number } = {}) {
  const timing = options.appear ? "duration = 1" : "trigger = \"change\"\n    duration = 0.5";
  const frames = options.appear
    ? "\n  keyframes {\n    (0%) {\n      mouth {\n        state = \"smile\"\n      }\n    }\n    (100%) {\n      mouth {\n        state = \"frown\"\n      }\n    }\n  }"
    : "";
  const lines = options.appear ? "  [[show portrait mia]]\n  Mia waits." : [
    "  [[show portrait mia:mouth.smile]]\n  Mia smiles.",
    "  [[show portrait mia:mouth.frown]]\n  Mia frowns.",
    "  [[show portrait mia:mouth.smile]]\n  Mia smiles.",
    "  [[show portrait mia:mouth.frown]]\n  Mia frowns.",
  ].join("\n");
  const source = 'define morph.mouth_motion {\n  method = "match"\n  timing {\n    ' + timing + '\n    easing = "' + easing +
    '"\n  }' + frames + '\n}\n\nscene start\n' + lines + '\nend\n';
  const h = createDOMHarness(source, 0, { files });
  restoreLayout = layOutPictures(h.overlay.ownerDocument);
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => h.game.program.morphs,
      readSource: inlineMorphSource(() => h.game.program.context),
    }),
    seed: "test",
    requestFrame: () => 0,
    cancelFrame: () => {},
  });
  const canvases = drawPosesOnCanvases(playback, { files });
  if (options.poses !== undefined) {
    const budget = options.poses * 400 * 300 * 4;
    Object.defineProperty(playback, "frameBudget", { configurable: true, get: () => () => budget, set: () => {} });
  }
  await h.ready;
  h.jumpTo("start");
  const span = () => h.overlay.querySelector(".portrait .image > .instance");
  const layer = () => (span() as (HTMLElement & { __sdMorph?: any }) | null)?.__sdMorph;
  const shadow = () => span()?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
  const y = () => {
    if (!layer()?.drawn || canvases.shownText(shadow()) === undefined) return undefined;
    const path = [...canvases.shownDoc(shadow()).querySelectorAll("path")].find(
      (node) => !/display:\s*none/.test(node.closest("[style*='display']")?.getAttribute("style") ?? ""),
    );
    return path?.getAttribute("d")?.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)?.[1];
  };
  const display = async () => {
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
  };
  const next = async () => {
    const last = shadow();
    await display();
    for (let clock = 0; clock < 1000; clock += 1) {
      if (shadow() !== last && y() !== undefined) {
        playback.advance(0);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("Replacement portrait did not draw");
  };
  if (!options.appear) await display();
  await next();
  return {
    next,
    advance: (seconds: number) => playback.advance(seconds),
    y: () => Number(y()),
    offsets: () => {
      return [...layer().images[0].poses.sets[0].frames.values()].flatMap(
        (frame: { offsets: Record<string, number> }) => Object.values(frame.offsets),
      );
    },
  };
}

test("a one-sided undershoot draws its peak with a three-pose budget", async () => {
  const player = await start("linear(0, -0.2 50%, 1)", { appear: true, poses: 3 });
  player.advance(0.5);
  expect(player.y()).toBe(48);
  player.advance(0.5);
  expect(player.y()).toBe(60);
});

test("a forward change ending below zero still finishes on the new drawing", async () => {
  const player = await start("linear(0, 1.4 50%, -0.2)");
  player.advance(0.25);
  expect(player.y()).toBe(64);
  player.advance(0.5);
  expect(player.y()).toBe(60);
});

test("equal budgets keep the drawn frame at a half-step reversal", async () => {
  const player = await start("linear(0, -0.1 25%, 0.15 50%, 1)");
  player.advance(0.25);
  const before = player.y();
  expect(before).toBeGreaterThan(50);
  expect(before).toBeLessThan(53);
  await player.next();
  expect(player.y()).toBe(before);
});

test("equal budgets keep the drawn frame when a reversal lands on a rounding tie", async () => {
  const player = await start("linear(0, -0.05 25%, 0.3625 50%, 1)");
  player.advance(0.25);
  const before = player.y();
  expect(Number.isFinite(before)).toBe(true);
  await player.next();
  expect(player.y()).toBe(before);
});

test("a third change can finish even when its entire easing lies beyond the end", async () => {
  const player = await start("linear(1.2, 1.4 50%, 1.3)");
  player.advance(0.05);
  const first = player.y();
  expect(first).toBeGreaterThan(60);
  await player.next();
  expect(player.y()).toBe(first);
  await player.next();
  expect(player.y()).toBe(first);
  player.advance(0.6);
  expect(player.y()).toBe(60);
});

test("a third change resumes from a turned play that has advanced", async () => {
  const player = await start("linear(0, 1.2 50%, 1)");
  player.advance(0.25);
  expect(player.y()).toBe(62);
  await player.next();
  expect(player.y()).toBe(62);
  player.advance(0.25);
  const second = player.y();
  expect(second).toBeLessThan(50);
  await player.next();
  expect(player.y()).toBe(second);
  const seen: number[] = [];
  for (let tick = 0; tick < 12; tick += 1) {
    player.advance(0.05);
    seen.push(player.y());
  }
  expect(Math.min(...seen)).toBeGreaterThanOrEqual(48);
  expect(Math.max(...seen)).toBeLessThanOrEqual(62);
  expect(player.y()).toBe(60);
});

test("a finite peak keeps every pose offset finite even when a grid product overflows", async () => {
  const player = await start("linear(0, 1e307 50%, 1)", { appear: true });
  const offsets = player.offsets();
  expect(offsets.length).toBeGreaterThan(2);
  expect(offsets.filter((offset) => !Number.isFinite(offset))).toEqual([]);
});

function timeline(direction: MorphTiming["direction"], changes: Partial<MorphTiming> = {}) {
  return new MorphTimeline({
    trigger: "appear",
    duration: 1,
    delay: 0,
    iterations: 2,
    iteration_delay_min: 1,
    iteration_delay_max: 1,
    easing: "linear(-0.2, 1.4 50%, 1.2)",
    direction,
    ...changes,
  } as MorphTiming, morphRandom("test"));
}

test.each([
  ["reverse", 0, 0],
  ["alternate", 1, 0],
  ["alternate-reverse", 0, 1],
] as const)("holds the correct end through %s gaps and completion", (direction, first, last) => {
  const clock = timeline(direction);
  expect(clock.at(1.5)).toEqual({ phase: "between", play: 0, offset: first });
  expect(clock.at(3.1)).toEqual({ phase: "done", play: 1, offset: last });
});

test.each([
  ["normal", 1],
  ["reverse", 0],
] as const)("holds %s speech replay and its terminal offset across gaps", (direction, end) => {
  const clock = timeline(direction, {
    trigger: "speech",
    sync: "beep",
    replay: [{ from: 0.15, to: 0.65, chance: 1, count: 1 }],
  });
  clock.speak([[0, 0.05], [0.9, 3]], -0.1, [0]);
  expect(clock.at(0.895)).toEqual({ phase: "playing", play: 0, offset: 0.65 });
  expect(clock.at(2.8)).toEqual({ phase: "between", play: 0, offset: end });
  expect(clock.at(3.1)).toEqual({ phase: "off" });
});
