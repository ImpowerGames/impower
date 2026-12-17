import { afterEach, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { easingProblem } from "@impower/sparkdown/src/compiler/morph/morphSchema";
import { morphEasingRange, parseMorphEasing } from "@impower/sparkdown/src/morph/easing";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const drawing = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
  <g data-name="mouth.smile default"><path data-name="lip" d="M10,50 C30,80 70,80 90,50 C70,60 30,60 10,50Z" fill="#a33"/></g>
  <g data-name="mouth.frown"><path data-name="lip" d="M10,60 C30,30 70,30 90,60 C70,50 30,50 10,60Z" fill="#a33"/></g>
</svg>`;
const files = [{ uri: "inmemory:///mia.svg", type: "image", name: "mia", ext: "svg", data: drawing }];

let restoreLayout: (() => void) | undefined;
afterEach(() => {
  restoreLayout?.();
  restoreLayout = undefined;
});

async function portrait(easing: string, mode: "change" | "appear" | "replay", art = files, fields = "") {
  const extras = mode === "change" ? "" : `
  keyframes {
    (0%) {
      mouth {
        state = "smile"
      }
    }
    (100%) {
      mouth {
        state = "frown"
      }
    }
  }${mode === "replay" ? `
  replay {
    from = "25%"
    to = "50%"
    chance = "100%"
    delay_min = 1
    delay_max = 1
  }` : ""}`;
  const beats = mode === "change" ? ["smile", "frown", "smile"].map((state) =>
    `  [[show portrait mia:mouth.${state}]]\n  Mia ${state}s.`,
  ).join("\n") : "  [[show portrait mia]]\n  Mia waits.";
  const source = `define morph.probe {
  method = "match"
${fields}  timing {
    trigger = "${mode === "change" ? "change" : "appear"}"
    duration = 0.5
    easing = "${easing}"
  }${extras}
}

scene start
${beats}
end
`;
  const harness = createDOMHarness(source, 0, { files: art });
  restoreLayout = layOutPictures(harness.overlay.ownerDocument);
  const playback = MorphPlayback.for(harness.overlay);
  playback.configure({
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => harness.game.program.morphs,
      readSource: inlineMorphSource(() => harness.game.program.context),
    }),
    requestFrame: () => 0,
    cancelFrame: () => {},
  });
  const canvases = drawPosesOnCanvases(playback, { files: art });
  await harness.ready;
  harness.jumpTo("start");

  const span = () => harness.overlay.querySelector(".portrait .image > .instance") as (HTMLElement & { __sdMorph?: { drawn: boolean } }) | null;
  const shadow = () => span()?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
  const visiblePath = () => {
    if (!span()?.__sdMorph?.drawn || canvases.shownText(shadow()) === undefined) return undefined;
    return [...canvases.shownDoc(shadow()).querySelectorAll("path")].find(
      (node) => !node.closest("defs") && !/display:\s*none/.test(node.closest("[style*='display']")?.getAttribute("style") ?? ""),
    );
  };
  const path = () => visiblePath()?.getAttribute("d") ?? undefined;
  const next = async (hasMorph: boolean) => {
    const old = shadow();
    await harness.display(harness.nextBeat()!, false);
    await flushMicrotasks(10);
    if (!hasMorph) return;
    for (let attempt = 0; attempt < 1000; attempt++) {
      if (shadow() !== old && path() !== undefined) {
        playback.advance(0);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("The expected morph frame did not draw");
  };
  await next(mode !== "change");
  if (mode === "change") await next(true);
  return {
    next: () => next(true),
    advance: (seconds: number) => playback.advance(seconds),
    path,
    style: () => visiblePath()?.getAttribute("style"),
    fill: () => visiblePath()?.getAttribute("fill") ?? undefined,
    heads: () => [...(playback as unknown as { occurrences: Map<string, Parameters<MorphPlayback["playhead"]>[0]> }).occurrences.values()].map((occurrence) => playback.playhead(occurrence)).filter((head): head is typeof head & { offset: number } => "offset" in head),
    y: () => Number(path()?.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)?.[1]),
  };
}

test.each([["linear", 55], ["linear(0, 2 1%, 2 99%, 1)", 55]])("a replay holds the authored halfway pose under %s", async (easing, expected) => {
  const player = await portrait(String(easing), "replay");
  player.advance(0.30);
  expect(player.y()).toBe(expected);
  player.advance(0.40);
  expect(player.y()).toBe(expected);
});

test("a shorter second overshoot still draws at its own peak", async () => {
  const player = await portrait("linear(0, 1.5 25%, 1 26%, 1 54%, 1.1 55%, 1 56%, 1)", "appear");
  player.advance(0.125);
  expect(player.y()).toBe(65);
  player.advance(0.15);
  expect(player.y()).toBe(61);
});

test("a pair painted with different patterns, drawn on its start drawing, holds the arrival painting past the end", async () => {
  const defs = '<defs><pattern id="dots" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0,0H2V2H0Z" fill="#a33"/></pattern><pattern id="stripes" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0,0H4V1H0Z" fill="#33a"/></pattern></defs>';
  const painted = drawing.replace('fill="#a33"', 'fill="url(#dots)"').replace('fill="#a33"', 'fill="url(#stripes)"').replace('height="100">', `height="100">${defs}`);
  const art = [{ ...files[0]!, data: painted }];
  const player = await portrait("linear(0, 1.4 50%, 1)", "appear", art, '  depth = "mouth.smile"\n');
  player.advance(0.25);
  expect(player.y()).toBe(60);
  expect(player.fill()).toContain("stripes");
  player.advance(0.15);
  expect(player.y()).toBe(60);
});

test("a turn-back on a constant easing far past its end keeps a finite playhead and finishes on the end drawing", async () => {
  const player = await portrait("linear(9e307, 9e307)", "change");
  player.advance(0.05);
  await player.next();
  player.advance(1);
  const heads = player.heads();
  expect(heads.length).toBeGreaterThan(0);
  for (const head of heads) expect(Number.isFinite(head.offset)).toBe(true);
  expect(player.y()).toBe(50);
});

test("a turn-back before a final stop jump has visible time to settle", async () => {
  const player = await portrait("linear(0, 1.4 50%, 0 75%, 0 100%, 1 100%)", "change");
  player.advance(0.25);
  expect(player.y()).toBe(64);
  await player.next();
  expect(player.y()).toBe(64);
  player.advance(0.001);
  expect(player.y()).toBeGreaterThan(50);
});

test.each(["cubic-bezier(0.25, 1e308, 0.75, 1e308)", "linear(-1e308, 1e308)"])(
  "valid finite easing %s gives finite values and encloses its midpoint",
  (easing) => {
    expect(easingProblem(easing)).toBeNull();
    const mid = parseMorphEasing(easing)!(0.5);
    expect(Number.isFinite(mid)).toBe(true);
    expect(morphEasingRange).toBeTypeOf("function");
    const range = morphEasingRange(easing);
    expect(mid).toBeGreaterThanOrEqual(range.min);
    expect(mid).toBeLessThanOrEqual(range.max);
  },
);

test("the existing large path assertion permits holding the endpoint", async () => {
  const player = await portrait("linear(0, 1e307 50%, 1)", "change");
  player.advance(0.25);
  expect(player.path()).toBeDefined();
  expect(player.path()).not.toMatch(/Infinity|NaN/);
});

test("path formatting preserves finite extrapolated coordinates above the rounding limit", async () => {
  const player = await portrait("linear(0, 1e305 50%, 1)", "change");
  player.advance(0.25);
  expect(player.path()).toBeDefined();
  expect(player.path()).not.toMatch(/Infinity|NaN/);
  expect(player.y()).toBeGreaterThan(1e305);
});
