import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource, type MorphHost } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { fixedSize, MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const SMILE = "M10,50 C30,80 70,80 90,50 C70,60 30,60 10,50Z";
const FROWN = "M10,60 C30,30 70,30 90,60 C70,50 30,50 10,60Z";

const face = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="mouth.smile default"><path data-name="lip" d="${SMILE}" fill="#a33"/></g>
<g data-name="mouth.frown"><path data-name="lip" d="${FROWN}" fill="#a33"/></g>
</svg>`;

const FILES = [{ uri: "inmemory:///mia.svg", type: "image", name: "mia", ext: "svg", data: face }];

const SWELL = `define morph.swell {
  method = "match"
  timing {
    duration = 1
    easing = "linear(0, 1.2 50%, 1)"
  }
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
  }
}

scene start
  [[show portrait mia]]
  Mia waits.
end
`;

const CHANGE = `define morph.bend {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.5
    easing = "linear(0, 1.2 50%, 1)"
  }
}

scene start
  [[show portrait mia:mouth.smile]]
  Mia smiles.
  [[show portrait mia:mouth.frown]]
  Then she does not.
  [[show portrait mia:mouth.smile]]
  She smiles again.
end
`;

function inProcessHost(program: () => any): MorphHost {
  return createMorphHost({
    service: new MorphBakeService(),
    channel: () => program().morphs,
    readSource: inlineMorphSource(() => program().context),
  });
}

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 2000; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const numbers = (d: string) => (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

const lipY = (d: string) => numbers(d)[1]!;

const offsetOf = (d: string) => (lipY(d) - 50) / 10;

let unlayOut: (() => void) | undefined;

afterEach(() => {
  unlayOut?.();
  unlayOut = undefined;
});

async function played(source: string, beats: number, budget?: (poses: number) => number) {
  const h = createDOMHarness(source, 0, { files: FILES });
  unlayOut = layOutPictures(h.overlay.ownerDocument);
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({ host: inProcessHost(() => h.game.program), seed: "test", requestFrame: () => 0, cancelFrame: () => {} });
  const poses = drawPosesOnCanvases(playback, { files: FILES });
  const pose = fixedSize({ width: 100, height: 100 }, h.overlay.ownerDocument.defaultView);
  if (budget) Object.defineProperty(playback, "frameBudget", { configurable: true, get: () => () => budget(pose.width * pose.height * 4), set: () => {} });
  await h.ready;
  h.jumpTo("start");
  for (let index = 0; index < beats; index++) {
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
  }
  const span = () => h.overlay.querySelector(".portrait .image > .instance") as HTMLElement | null;
  const layer = () => (span() as (HTMLElement & { __sdMorph?: any }) | null)?.__sdMorph;
  const shadow = () => span()?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
  const ready = () => !!layer()?.drawn && poses.shownText(shadow()) !== undefined;
  const lips = () =>
    Array.from(poses.shownDoc(shadow()).querySelectorAll("path"))
      .filter((el) => !/display:\s*none/.test(el.closest("[style*='display']")?.getAttribute("style") ?? el.getAttribute("style") ?? ""))
      .map((el) => el.getAttribute("d") ?? "");
  const next = async () => {
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
  };
  return { playback, layer, shadow, ready, lips, next, poses };
}

const plannedOffsets = (layer: any): number[] =>
  [...layer.images[0].poses.sets[0].frames.values()].flatMap((frame: { offsets: Record<string, number> }) => Object.values(frame.offsets));

describe("a tween whose easing overshoots plans and draws poses past its end (#3064)", () => {
  test("the poses planned for the play include offsets past the end, and the play draws them", async () => {
    const { playback, layer, ready, lips, poses } = await played(SWELL, 1);
    await until(() => ready() && lips().length > 0, "the morph's view");
    const offsets = plannedOffsets(layer());
    expect(Math.max(...offsets)).toBe(1.2);
    expect(offsets.filter((offset) => offset > 1).length).toBeGreaterThanOrEqual(4);
    expect(offsets).toContain(1.2);
    const made = poses.rasterized.length;
    playback.advance(0.5);
    expect(offsetOf(lips()[0]!)).toBeCloseTo(1.2, 3);
    expect(numbers(lips()[0]!)[0]).toBeCloseTo(10, 6);
    playback.advance(0.5);
    expect(numbers(lips()[0]!)).toEqual(numbers(FROWN));
    expect(poses.rasterized).toHaveLength(made);
  });

  test("the grid past the end stays within `MAX_POSE_FRAMES`", async () => {
    const { layer, ready, lips } = await played(SWELL.replace("duration = 1", "duration = 100"), 1);
    await until(() => ready() && lips().length > 0, "the morph's view");
    const set = layer().images[0].poses.sets[0];
    expect(set.grids[0]).toBeLessThanOrEqual(256);
    expect(set.frames.size).toBeLessThanOrEqual(256);
    expect(set.frames.size).toBeGreaterThan(200);
    expect(Math.max(...plannedOffsets(layer()))).toBe(1.2);
  });

  test("a curve that reaches far past its end keeps a bounded grid across its whole reach and draws its peak", async () => {
    const { playback, layer, ready, lips } = await played(SWELL.replace("linear(0, 1.2 50%, 1)", "linear(0, 300 50%, 1)"), 1);
    await until(() => ready() && lips().length > 0, "the morph's view");
    const offsets = plannedOffsets(layer());
    expect(offsets.length).toBeLessThanOrEqual(256);
    expect(Math.max(...offsets)).toBe(300);
    playback.advance(0.5);
    expect(offsetOf(lips()[0]!)).toBeCloseTo(300, 3);
    playback.advance(0.5);
    expect(numbers(lips()[0]!)).toEqual(numbers(FROWN));
  });

  test("a curve whose peak is billions past its end plans and plays without failing", async () => {
    const { playback, layer, ready, lips } = await played(SWELL.replace("linear(0, 1.2 50%, 1)", "linear(0, 5000000000 50%, 1)"), 1);
    await until(() => ready() && lips().length > 0, "the morph's view");
    expect(plannedOffsets(layer()).length).toBeLessThanOrEqual(256);
    playback.advance(0.5);
    expect(offsetOf(lips()[0]!) / 5000000000).toBeCloseTo(1, 6);
    playback.advance(0.5);
    expect(numbers(lips()[0]!)).toEqual(numbers(FROWN));
  });

  test("an easing within 0 and 1 whose stops list an unreached value keeps its ordinary grid", async () => {
    const { playback, ready, lips } = await played(SWELL.replace("linear(0, 1.2 50%, 1)", "linear(0, 0 50%, 100 50%, 0 50%, 1)"), 1);
    await until(() => ready() && lips().length > 0, "the morph's view");
    playback.advance(0.875);
    expect(offsetOf(lips()[0]!)).toBeCloseTo(0.75, 3);
  });

  test("a one-sided overshoot with room for three poses still draws its peak", async () => {
    const { playback, layer, ready, lips } = await played(SWELL, 1, (bytes) => 3 * bytes);
    await until(() => ready() && lips().length > 0, "the morph's view");
    expect(Math.max(...plannedOffsets(layer()))).toBe(1.2);
    playback.advance(0.5);
    expect(offsetOf(lips()[0]!)).toBeCloseTo(1.2, 3);
  });

  test("the grid past the end stays within the frame budget", async () => {
    const { layer, ready, lips } = await played(SWELL, 1, (bytes) => 12 * bytes);
    await until(() => ready() && lips().length > 0, "the morph's view");
    const offsets = plannedOffsets(layer());
    expect(offsets.length).toBeLessThanOrEqual(12);
    expect(offsets.length).toBeGreaterThan(6);
    expect(Math.max(...offsets)).toBeGreaterThan(1);
  });
});

describe("a change whose easing ends past 1 (#3064)", () => {
  test("swells past its end and settles on the end drawing", async () => {
    const { playback, ready, lips } = await played(CHANGE.replace("linear(0, 1.2 50%, 1)", "linear(0, 1.5 50%, 1.2)"), 2);
    await until(() => ready() && lips().length > 0, "the change's view");
    playback.advance(0);
    playback.advance(0.25);
    expect(offsetOf(lips()[0]!)).toBeCloseTo(1.5, 3);
    playback.advance(0.5);
    expect(numbers(lips()[0]!)).toEqual(numbers(FROWN));
  });
});

describe("a change that reverses an overshooting change (#3064)", () => {
  test("keeps exactly the frame the turned-back change drew when it is reversed between grid steps", async () => {
    const { playback, shadow, ready, lips, next } = await played(CHANGE, 2);
    await until(() => ready() && lips().length > 0, "the first change's view");
    playback.advance(0);
    playback.advance(0.15);
    const before = lips()[0]!;
    expect(offsetOf(before)).toBeGreaterThan(0.6);
    expect(offsetOf(before)).toBeLessThanOrEqual(0.8);
    const interrupted = shadow();
    await next();
    await until(() => shadow() !== interrupted && ready() && lips().length > 0, "the turning change's view");
    playback.advance(0);
    expect(lips()[0]).toBe(before);
  });

  test("resumes from the frame on screen, which its own play draws, and draws no frame outside both plays", async () => {
    const { playback, shadow, ready, lips, next, layer } = await played(CHANGE, 2);
    await until(() => ready() && lips().length > 0, "the first change's view");
    playback.advance(0);
    playback.advance(0.25);
    const between = lips()[0]!;
    expect(offsetOf(between)).toBeCloseTo(1.2, 3);
    const interrupted = shadow();
    await next();
    await until(() => shadow() !== interrupted && ready() && lips().length > 0, "the turning change's view");
    playback.advance(0);
    const first = lips()[0]!;
    numbers(first).forEach((value, i) => expect(value).toBeCloseTo(numbers(between)[i]!, 0));
    expect(plannedOffsets(layer()).some((offset) => Math.abs(offset - offsetOf(first)) < 1e-3)).toBe(true);
    const seen: number[] = [];
    for (let tick = 0; tick < 70; tick++) {
      playback.advance(0.01);
      seen.push(offsetOf(lips()[0]!));
    }
    for (const offset of seen) {
      expect(offset).toBeGreaterThanOrEqual(-0.2 - 1e-3);
      expect(offset).toBeLessThanOrEqual(1.2 + 1e-3);
    }
    seen.slice(1).forEach((offset, i) => expect(Math.abs(offset - seen[i]!)).toBeLessThanOrEqual(0.2 + 1e-9));
    expect(Math.min(...seen)).toBeLessThan(0);
    expect(numbers(lips()[0]!)).toEqual(numbers(SMILE));
  });
});
