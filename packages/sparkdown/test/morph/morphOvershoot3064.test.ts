import { describe, expect, test } from "vitest";
import { bakeMorphArtifact } from "../../src/morph/bake";
import { readColor } from "../../src/morph/color";
import { morphEasingRange, morphEasingResume, parseMorphEasing } from "../../src/morph/easing";
import { buildMorphRecipe } from "../../src/morph/recipe";
import { morphFrameState, renderMorphAt } from "../../src/morph/render";
import { MorphTimeline, morphRandom } from "../../src/morph/timeline";
import type { MorphArtifact, MorphRecipe, MorphTiming } from "../../src/morph/types";
import { parse } from "../../src/txml/txml";
import { blink, portrait, spreadBlink, spreadPortrait } from "./fixtures";

type Element = { tagName: string; attributes: Record<string, string>; children: unknown[] };

const elements = (svg: string): Element[] => {
  const out: Element[] = [];
  const walk = (nodes: unknown[]) => {
    for (const node of nodes) {
      if (node && typeof node === "object") {
        out.push(node as Element);
        walk((node as Element).children);
      }
    }
  };
  const doc = parse(svg);
  walk(Array.isArray(doc) ? doc : [doc]);
  return out;
};

const shownArms = (svg: string) =>
  elements(svg).filter((e) => e.attributes["data-name"] === "arm-left" && e.attributes["data-morph"] && !/display:none/.test(e.attributes["style"] ?? ""));

const box = (d: string) => {
  const values = [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  const xs = values.filter((_, i) => i % 2 === 0);
  const ys = values.filter((_, i) => i % 2 === 1);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
};

const ARM = (poses: Record<string, string>, fills: Record<string, string> = {}) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
${Object.entries(poses)
  .map(([state, d], i) => `<g data-name="arm.${state}${i === 0 ? " default" : ""}"><path data-name="arm-left" d="${d}" fill="${fills[state] ?? "#345"}"/></g>`)
  .join("\n")}
</svg>`;

const DOWN = "M10,60H30V90H10Z";
const WIDE = "M0,0H40V40H0Z";
const TALL = "M20,20H40V100H20Z";

const raise = (states: string[], root: Record<string, unknown> = {}): MorphRecipe =>
  buildMorphRecipe("raise", {
    blend: "morph",
    method: "match",
    fallback: "fade",
    keyframes: states.map((state, i) => ({ offset: i / (states.length - 1), arm: { state } })),
    ...root,
  });

const bake = (source: string, recipe: MorphRecipe): MorphArtifact => {
  const artifact = bakeMorphArtifact({ source, selection: {}, recipes: [recipe], key: "k", variant: "arm" });
  expect(artifact.status).toBe("live");
  expect(artifact.diagnostics).toEqual([]);
  return artifact;
};

const armAt = (artifact: MorphArtifact, offset: number) => {
  const shown = shownArms(renderMorphAt(artifact, offset));
  expect(shown).toHaveLength(1);
  return shown[0]!;
};

describe("an easing's reach", () => {
  test("covers every value a curve gives between its ends", () => {
    expect(morphEasingRange).toBeTypeOf("function");
    expect(morphEasingRange("linear")).toEqual({ min: 0, max: 1 });
    expect(morphEasingRange("ease-in-out")).toEqual({ min: 0, max: 1 });
    expect(morphEasingRange("steps(4)")).toEqual({ min: 0, max: 1 });
    expect(morphEasingRange("linear(0, 1.2 50%, 1)")).toEqual({ min: 0, max: 1.2 });
    expect(morphEasingRange("linear(0, -0.25 30%, 1.5 60%, 1)")).toEqual({ min: -0.25, max: 1.5 });
    const rim = morphEasingRange("cubic-bezier(0.541, 1.65, 0.609, 1.65)");
    expect(rim.min).toBe(0);
    expect(rim.max).toBeGreaterThan(1.2);
    let peak = 0;
    const curve = parseMorphEasing("cubic-bezier(0.541, 1.65, 0.609, 1.65)")!;
    for (let i = 0; i <= 10000; i++) peak = Math.max(peak, curve(i / 10000));
    expect(rim.max).toBeCloseTo(peak, 6);
    const both = morphEasingRange("cubic-bezier(0.5, -0.6, 0.5, 1.6)");
    expect(both.min).toBeLessThan(0);
    expect(both.max).toBeGreaterThan(1);
  });

  test("covers the value a `linear()` approaches before a jump at its last stop", () => {
    expect(morphEasingRange("linear(0, 2 100%, 1 100%)")).toEqual({ min: 0, max: 2 });
    expect(parseMorphEasing("linear(0, 2 100%, 1 100%)")!(0.75)).toBeCloseTo(1.5, 9);
  });
});

describe("where a turned-back change resumes its own play", () => {
  test("an easing within 0 and 1 resumes at the last moment at or below the offset, as before", () => {
    expect(morphEasingResume("linear", 0.3).position).toBeCloseTo(0.3, 9);
    expect(morphEasingResume("linear(0.2, 1)", 0.1)).toEqual({ position: 0, value: 0.2 });
    expect(morphEasingResume("steps(4, start)", 0)).toEqual({ position: 0, value: 0.25 });
  });

  test("a peak or trough reached at a single stop is found, so the play does not skip to its end", () => {
    const deep = "linear(0, -0.5 25%, 1.1 50.01%, 1)";
    const peak = morphEasingResume(deep, 1.5);
    expect(peak.position).toBeCloseTo(0.5001, 9);
    expect(peak.value).toBeCloseTo(1.1, 9);
    const trough = morphEasingResume("linear(0, -0.4 33.33%, 1)", -1);
    expect(trough.position).toBeCloseTo(0.3333, 9);
    expect(trough.value).toBeCloseTo(-0.4, 9);
  });

  test("a value only approached before a jump resumes where the curve comes nearest to it", () => {
    const jump = morphEasingResume("linear(0, 2 100%, 1 100%)", 2);
    expect(jump.position).toBeGreaterThan(0.99);
    expect(jump.position).toBeLessThan(1);
    expect(jump.value).toBeGreaterThan(1.99);
  });
});

describe("a play's progress follows an easing past its ends", () => {
  const timing = (easing: string, overrides: Partial<MorphTiming> = {}): MorphTiming => ({
    duration: 1,
    delay: 0,
    easing,
    iterations: 1,
    direction: "normal",
    ...overrides,
  });
  const offsetAt = (timeline: MorphTimeline, t: number) => {
    const head = timeline.at(t);
    return "offset" in head ? head.offset : head.phase;
  };

  test("an easing above 1 or below 0 gives offsets past the play's ends, and the play settles on its end", () => {
    const over = new MorphTimeline(timing("linear(0, 1.2 50%, 1)"), morphRandom("s"));
    expect(offsetAt(over, 0.5)).toBeCloseTo(1.2, 9);
    expect(offsetAt(over, 0.25)).toBeCloseTo(0.6, 9);
    expect(offsetAt(over, 2)).toBe(1);
    const under = new MorphTimeline(timing("linear(0, -0.2 50%, 1)"), morphRandom("s"));
    expect(offsetAt(under, 0.5)).toBeCloseTo(-0.2, 9);
    const back = new MorphTimeline(timing("linear(0, 1.2 50%, 1)", { direction: "reverse", iterations: 2, iteration_delay_min: 1, iteration_delay_max: 1 }), morphRandom("s"));
    expect(offsetAt(back, 0.5)).toBeCloseTo(1.2, 9);
    expect(offsetAt(back, 1.5)).toBe(0);
  });

  test("the rim's easing swells past its end shape and settles on it", () => {
    const rim = new MorphTimeline(timing("cubic-bezier(0.541, 1.65, 0.609, 1.65)", { duration: 0.08 }), morphRandom("s"));
    let peak = 0;
    for (let t = 0; t < 0.08; t += 0.001) peak = Math.max(peak, offsetAt(rim, t) as number);
    expect(peak).toBeGreaterThan(1.2);
    expect(offsetAt(rim, 0.1)).toBe(1);
  });
});

describe("`match` drawings carry on past their end shape", () => {
  const twoPoses = bake(ARM({ down: DOWN, wide: WIDE }), raise(["down", "wide"]));

  test("at an offset of 1.2 each point lies 20% past its end position along its line", () => {
    expect(armAt(twoPoses, 1).attributes["d"]).toBe(WIDE);
    expect(box(armAt(twoPoses, 1.2).attributes["d"]!)).toEqual({ left: -2, right: 42, top: -12, bottom: 30 });
  });

  test("below 0 the points lie past their start positions the same way", () => {
    expect(armAt(twoPoses, 0).attributes["d"]).toBe(DOWN);
    expect(box(armAt(twoPoses, -0.2).attributes["d"]!)).toEqual({ left: 12, right: 28, top: 72, bottom: 100 });
  });

  test("a morph with three poses continues its last segment past the last pose and its first before the first", () => {
    const there = bake(ARM({ down: DOWN, wide: WIDE, tall: TALL }), raise(["down", "wide", "tall"]));
    expect(box(armAt(there, 1.2).attributes["d"]!)).toEqual({ left: 28, right: 40, top: 28, bottom: 124 });
    expect(box(armAt(there, -0.2).attributes["d"]!)).toEqual({ left: 14, right: 26, top: 84, bottom: 110 });
    expect(armAt(there, 0.5).attributes["d"]).toBe(WIDE);
  });

  test("a colour holds its end while its shape carries on", () => {
    const painted = bake(ARM({ down: DOWN, wide: WIDE }, { down: "#f00", wide: "#00f" }), raise(["down", "wide"]));
    const over = armAt(painted, 1.2);
    const fill = /(?:^|;)fill:([^;]+)/.exec(over.attributes["style"] ?? "")?.[1] ?? over.attributes["fill"]!;
    expect(readColor(fill)).toEqual(readColor("#00f"));
    expect(box(over.attributes["d"]!)).toEqual({ left: -2, right: 42, top: -12, bottom: 30 });
  });

  test("a see-through gradient keeps its own stops past the end, with no spread applied", () => {
    const artifact = bakeMorphArtifact({
      source: spreadPortrait(),
      selection: {},
      recipes: [spreadBlink({ veiled: { spread: "1px" } }, {}, ["open", "closed"])],
      key: "spread",
      variant: "spread",
    });
    const node = artifact.parts
      .filter((p) => p.kind === "live")
      .flatMap((p) => elements(p.svg))
      .find((e) => e.attributes["data-name"] === "veiled" && e.attributes["data-morph"])!.attributes["data-morph"]!;
    const track = artifact.segments[0]!.transitions.find((t) => t.kind === "morph" && (t.from === node || t.to === node))!;
    if (track.kind !== "morph") throw new Error("not a morph");
    expect(track.overshoot).toBe(true);
    const between = morphFrameState(artifact, { eyes: { segment: 0, progress: 0.5 } });
    expect(between.spread.get(track.draw)).toBe(1);
    const past = morphFrameState(artifact, { eyes: { segment: 0, progress: 1.2 } });
    expect(past.shown.has(track.draw)).toBe(true);
    expect(past.spread.has(track.draw)).toBe(false);
    expect(past.opacity.get(track.draw)).toBeUndefined();
    const copy = /^url\(#(.*)\)$/.exec(past.paint.get(track.draw)!["fill"]!)![1]!;
    for (const stop of past.gradients.get(copy)!.stops) expect(readColor(stop["stop-color"])).toEqual({ kind: "color", color: expect.arrayContaining([0.5]) });
  });

  test("`bend` pairs, fades and clip openings hold their ends", () => {
    const bent = bake(ARM({ down: DOWN, wide: WIDE }), raise(["down", "wide"], { method: "bend" }));
    const faded = bake(ARM({ down: DOWN, wide: WIDE }), raise(["down", "wide"], { blend: "fade" }));
    const clipped = bakeMorphArtifact({ source: portrait(), selection: {}, recipes: [blink()], key: "k", variant: "bunny" });
    expect(clipped.status).toBe("live");
    for (const artifact of [bent, faded, clipped]) {
      expect(renderMorphAt(artifact, 1.2)).toBe(renderMorphAt(artifact, 1));
      expect(renderMorphAt(artifact, -0.2)).toBe(renderMorphAt(artifact, 0));
    }
  });
});
