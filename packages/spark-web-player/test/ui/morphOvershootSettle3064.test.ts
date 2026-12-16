import { afterEach, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { MorphTimeline, morphRandom } from "@impower/sparkdown/src/morph/timeline";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const face = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">' +
  '<g data-name="mouth.smile default"><path data-name="lip" d="M10,50 C30,80 70,80 90,50 C70,60 30,60 10,50Z" fill="#a33"/></g>' +
  '<g data-name="mouth.frown"><path data-name="lip" d="M10,60 C30,30 70,30 90,60 C70,50 30,50 10,60Z" fill="#a33"/></g></svg>';
const files = [{ uri: "inmemory:///mia.svg", type: "image", name: "mia", ext: "svg", data: face }];

let restoreLayout: (() => void) | undefined;
afterEach(() => restoreLayout?.());

async function player(easing: string) {
  const lines = ["smile", "frown", "smile", "frown"].map(
    (state) => "  [[show portrait mia:mouth." + state + "]]\n  Mia " + state + "s.",
  );
  const source = [
    "define morph.mouth_motion {", '  method = "match"', "  timing {", '    trigger = "change"',
    "    duration = 0.5", '    easing = "' + easing + '"', "  }", "}", "", "scene start", ...lines, "end", "",
  ].join("\n");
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
  await h.ready;
  h.jumpTo("start");

  const span = () => h.overlay.querySelector(".portrait .image > .instance") as (HTMLElement & { __sdMorph?: { drawn: boolean } }) | null;
  const shadow = () => span()?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
  const path = () => {
    if (!span()?.__sdMorph?.drawn || canvases.shownText(shadow()) === undefined) return undefined;
    return [...canvases.shownDoc(shadow()).querySelectorAll("path")].find(
      (node) => !/display:\s*none/.test(node.closest("[style*='display']")?.getAttribute("style") ?? ""),
    )?.getAttribute("d");
  };
  const display = async () => {
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
  };
  const next = async () => {
    const last = shadow();
    await display();
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      if (shadow() !== last && path() !== undefined) {
        playback.advance(0);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("Replacement portrait did not draw");
  };

  await display();
  await next();
  return {
    next,
    advance: (seconds: number) => playback.advance(seconds),
    path,
    y: () => Number(path()?.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)?.[1]),
  };
}

test("an overshooting curve with an in-range last stop settles on the selected drawing", async () => {
  const portrait = await player("linear(0, 1.5 50%, 0.8)");
  portrait.advance(0.25);
  expect(portrait.y()).toBe(65);
  portrait.advance(0.50);
  expect(portrait.y()).toBe(60);
});

test("an undershoot turns back from the displayed drawing for more than zero time", async () => {
  const portrait = await player("linear(0, -0.4 50%, 1)");
  portrait.advance(0.25);
  expect(portrait.y()).toBe(46);
  await portrait.next();
  expect(portrait.y()).toBe(46);
  portrait.advance(0.001);
  expect(portrait.y()).toBeLessThan(50);
});

test("a change ending below zero can still continue after a reversal", async () => {
  const portrait = await player("linear(0, 1.4 50%, -0.2)");
  portrait.advance(0.25);
  await portrait.next();
  expect(portrait.y()).toBe(64);
  portrait.advance(0.001);
  expect(portrait.y()).toBeGreaterThan(50);
});

test("a narrow positive lobe remains visible when the negative lobe is larger", async () => {
  const portrait = await player("linear(0, -2 25%, 1.1 75%, 1)");
  portrait.advance(0.375);
  expect(portrait.y()).toBeGreaterThan(60);
});

test.each([
  ["linear(0, -0.1 25%, 0.15 50%, 1)", 0.25],
  ["linear(0, -0.05 25%, 0.3625 50%, 1)", 0.25],
] as const)("a reversal preserves the displayed grid frame for %s", async (easing, time) => {
  const portrait = await player(easing);
  portrait.advance(time);
  const shown = portrait.y();
  expect(Number.isFinite(shown)).toBe(true);
  await portrait.next();
  expect(portrait.y()).toBe(shown);
});

test("a large but finite pose does not send Infinity to a path coordinate", async () => {
  const portrait = await player("linear(0, 1e307 50%, 1)");
  portrait.advance(0.25);
  expect(portrait.path()).toBeDefined();
  expect(portrait.path()).not.toMatch(/Infinity|NaN/);
});

test.each([["reverse", 0], ["alternate", 1], ["alternate-reverse", 0]] as const)(
  "an in-range endpoint on an overshooting curve settles on the direction's end during a %s gap",
  (direction, end) => {
    const clock = new MorphTimeline({
      trigger: "appear", duration: 1, delay: 0, direction, iterations: 2,
      iteration_delay_min: 1, iteration_delay_max: 1, easing: "linear(0.2, 1.4 50%, 0.8)",
    }, morphRandom("test"));
    expect(clock.at(1.5)).toEqual({ phase: "between", play: 0, offset: end });
  },
);
