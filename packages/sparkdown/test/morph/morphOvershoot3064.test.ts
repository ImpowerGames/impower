import { describe, expect, test } from "vitest";
import { bakeMorphArtifact } from "../../src/morph/bake";
import { readColor } from "../../src/morph/color";
import { morphEasingRange, morphEasingResume, morphEasingValues, parseMorphEasing } from "../../src/morph/easing";
import { buildMorphRecipe } from "../../src/morph/recipe";
import { morphFrameState, renderMorphAt } from "../../src/morph/render";
import { MorphTimeline, morphRandom } from "../../src/morph/timeline";
import type { MorphArtifact, MorphRecipe, MorphTiming } from "../../src/morph/types";
import { parse } from "../../src/txml/txml";
import { blink, gradientPortrait, paintBlink, portrait, spreadBlink, spreadPortrait } from "./fixtures";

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
    expect(morphEasingRange).toBeTypeOf("function");
    expect(morphEasingRange("linear(0, 2 100%, 1 100%)")).toEqual({ min: 0, max: 2 });
    expect(parseMorphEasing("linear(0, 2 100%, 1 100%)")!(0.75)).toBeCloseTo(1.5, 9);
  });

  test("keeps a `cubic-bezier()` peak whose turning-point arithmetic overflows", () => {
    expect(morphEasingRange).toBeTypeOf("function");
    const easing = "cubic-bezier(0.25, 1e155, 0.75, 2e155)";
    const middle = parseMorphEasing(easing)!(0.5);
    expect(Number.isFinite(middle)).toBe(true);
    expect(morphEasingRange(easing).max).toBeGreaterThanOrEqual(middle);
  });

  test("leaves out a `linear()` stop the curve neither reaches nor approaches", () => {
    expect(morphEasingRange).toBeTypeOf("function");
    expect(morphEasingRange("linear(0, 0 50%, 100 50%, 0 50%, 1)")).toEqual({ min: 0, max: 1 });
  });
});

describe("where a turned-back change resumes its own play", () => {
  test("an easing within 0 and 1 resumes at the last moment at or below the offset, as before", () => {
    expect(morphEasingResume).toBeTypeOf("function");
    expect(morphEasingResume("linear", 0.3).position).toBeCloseTo(0.3, 9);
    expect(morphEasingResume("linear(0.2, 1)", 0.1)).toEqual({ position: 0, value: 0.2 });
    expect(morphEasingResume("steps(4, start)", 0)).toEqual({ position: 0, value: 0.25 });
  });

  test("a peak or trough reached at a single stop is found, so the play does not skip to its end", () => {
    expect(morphEasingResume).toBeTypeOf("function");
    const deep = "linear(0, -0.5 25%, 1.1 50.01%, 1)";
    const peak = morphEasingResume(deep, 1.5);
    expect(peak.position).toBeCloseTo(0.5001, 9);
    expect(peak.value).toBeCloseTo(1.1, 9);
    const trough = morphEasingResume("linear(0, -0.4 33.33%, 1)", -1);
    expect(trough.position).toBeCloseTo(0.3333, 9);
    expect(trough.value).toBeCloseTo(-0.4, 9);
  });

  test("a value reached on a narrow ramp just before a jump is found there", () => {
    expect(morphEasingResume).toBeTypeOf("function");
    const ramp = "linear(0, -0.5 25%, 0 50.01%, 2 50.02%, 0 50.02%, 1)";
    expect(parseMorphEasing(ramp)!(0.50018)).toBeCloseTo(1.6, 6);
    const resume = morphEasingResume(ramp, 1.5);
    expect(resume.position).toBeCloseTo(0.5002, 9);
    expect(resume.position).toBeLessThan(0.5002);
    expect(resume.value).toBeCloseTo(2, 6);
  });

  test("an offset only the end of the play reaches resumes from the start, so the play has its duration to settle", () => {
    expect(morphEasingResume).toBeTypeOf("function");
    expect(morphEasingResume("linear(0, -0.4 50%, 1)", 1.4)).toEqual({ position: 0, value: 0 });
    expect(morphEasingResume("linear(0, 1.4 50%, -0.2)", -0.4)).toEqual({ position: 0, value: 0 });
    expect(morphEasingResume("linear(0, 1.4 50%, -0.2)", 1).position).toBe(1);
  });

  test("a value only approached at the very end of the play restarts it, so the gap has the play's duration to close", () => {
    expect(morphEasingResume).toBeTypeOf("function");
    expect(morphEasingResume("linear(0, 2 100%, 1 100%)", 2)).toEqual({ position: 0, value: 0 });
    expect(morphEasingResume("linear(0, 1.4 50%, 0 75%, 0 100%, 1 100%)", -0.4)).toEqual({ position: 0, value: 0 });
  });

  test("a value the curve reaches with time left resumes there", () => {
    expect(morphEasingResume).toBeTypeOf("function");
    const peak = morphEasingResume("linear(0, 1.4 50%, 0 75%, 0 100%, 1 100%)", 1.3);
    expect(peak.position).toBeGreaterThan(0.5);
    expect(peak.position).toBeLessThan(0.75);
  });
});

describe("easings with very large finite values", () => {
  test("give finite values between their ends", () => {
    const cubic = parseMorphEasing("cubic-bezier(0.25, 1e308, 0.75, 1e308)")!(0.5);
    expect(Number.isFinite(cubic)).toBe(true);
    expect(cubic).toBeGreaterThan(1e307);
    expect(morphEasingRange("cubic-bezier(0.25, 1e308, 0.75, 1e308)").max).toBeGreaterThanOrEqual(cubic);
    expect(parseMorphEasing("linear(-1e308, 1e308)")!(0.5)).toBe(0);
  });

  test("keep the reach of a `cubic-bezier()` whose derivative arithmetic overflows", () => {
    const cubic = parseMorphEasing("cubic-bezier(0.25, -1e307, 0.75, 1e307)")!;
    expect(cubic(0.25)).toBeLessThan(-1e306);
    expect(cubic(0.75)).toBeGreaterThan(1e306);
    expect(morphEasingRange).toBeTypeOf("function");
    expect(morphEasingRange("cubic-bezier(0.25, -1e307, 0.75, 1e307)").min).toBeLessThanOrEqual(cubic(0.25));
    expect(morphEasingRange("cubic-bezier(0.25, -1e307, 0.75, 1e307)").max).toBeGreaterThanOrEqual(cubic(0.75));
  });

  test("keep the reach of a `linear()` whose span times its input overflows", () => {
    expect(parseMorphEasing("linear(0 -100%, 1e308 100%)")!(0.5)).toBe(7.5e307);
    expect(morphEasingRange).toBeTypeOf("function");
    expect(morphEasingRange("linear(0 -100%, 1e308 100%)")).toEqual({ min: 5e307, max: 1e308 });
  });

  test("list every stop and turning value, so a narrow second peak is known", () => {
    expect(morphEasingValues).toBeTypeOf("function");
    expect(morphEasingValues("linear(0, 1.5 25%, 1 26%, 1 54%, 1.1 55%, 1 56%, 1)")).toEqual(expect.arrayContaining([1.5, 1.1]));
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

  test("a play whose easing ends past 1 holds its end pose once it finishes", () => {
    const ending = new MorphTimeline(timing("linear(0, 1.5 50%, 1.2)", { duration: 0.5, trigger: "change" }), morphRandom("s"));
    expect(offsetAt(ending, 0.25)).toBeCloseTo(1.5, 9);
    expect(offsetAt(ending, 0.4)).toBeGreaterThan(1.2);
    expect(ending.at(1)).toEqual({ phase: "done", play: 0, offset: 1 });
    const gapped = new MorphTimeline(timing("linear(0, 1.5 50%, 1.2)", { iterations: 2, iteration_delay_min: 1, iteration_delay_max: 1 }), morphRandom("s"));
    expect(gapped.at(1.5)).toEqual({ phase: "between", play: 0, offset: 1 });
  });

  test("a finished play rests on the end drawing of its own direction, and an end within 0 and 1 stays where it is", () => {
    const below = new MorphTimeline(timing("linear(0, 1.4 50%, -0.2)", { duration: 0.5, trigger: "change" }), morphRandom("s"));
    expect(offsetAt(below, 0.25)).toBeCloseTo(1.4, 9);
    expect(below.at(1)).toEqual({ phase: "done", play: 0, offset: 1 });
    const reversed = new MorphTimeline(timing("linear(1.3, 0.5 50%, 0)", { direction: "reverse" }), morphRandom("s"));
    expect(reversed.at(2)).toEqual({ phase: "done", play: 0, offset: 0 });
    const short = new MorphTimeline(timing("linear(0, 0.8)"), morphRandom("s"));
    expect(short.at(2)).toEqual({ phase: "done", play: 0, offset: 0.8 });
  });

  test("an overshooting curve whose last value lies within 0 and 1 still settles on the end of its direction", () => {
    const settle = new MorphTimeline(timing("linear(0, 1.5 50%, 0.8)", { duration: 0.5, trigger: "change" }), morphRandom("s"));
    expect(offsetAt(settle, 0.25)).toBeCloseTo(1.5, 9);
    expect(settle.at(1)).toEqual({ phase: "done", play: 0, offset: 1 });
    for (const [direction, end] of [["reverse", 0], ["alternate", 1], ["alternate-reverse", 0]] as const) {
      const gaps = new MorphTimeline(timing("linear(0.2, 1.4 50%, 0.8)", { direction, iterations: 2, iteration_delay_min: 1, iteration_delay_max: 1 }), morphRandom("s"));
      expect(gaps.at(1.5), direction).toEqual({ phase: "between", play: 0, offset: end });
    }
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

  test("a group whose outer poses sit inside the play holds them to the play's ends, then carries on along its outer segments", () => {
    const LOW = "M10,20H30V40H10Z";
    const HIGH = "M10,10H30V30H10Z";
    const recipe = buildMorphRecipe("reach", {
      blend: "morph",
      method: "match",
      fallback: "fade",
      keyframes: [
        { offset: 0.2, arm: { state: "low" } },
        { offset: 0.5, arm: { state: "high" } },
        { offset: 0.8, arm: { state: "low" } },
      ],
    });
    const held = bake(ARM({ low: LOW, high: HIGH }), recipe);
    for (const offset of [0, 0.1, 0.2, 0.8, 0.9, 1]) expect(armAt(held, offset).attributes["d"], String(offset)).toBe(LOW);
    expect(box(armAt(held, 1.1).attributes["d"]!)).toEqual({ left: 10, right: 30, top: 23.333, bottom: 43.333 });
    expect(box(armAt(held, -0.1).attributes["d"]!)).toEqual({ left: 10, right: 30, top: 23.333, bottom: 43.333 });
  });

  test("a `paints` colour on a partner's own arrival drawing holds past the end", () => {
    const source = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<g data-name="arm.low default"><path data-name="mark" d="M10,20H30V40H10Z" fill="#345"/></g>
<g data-name="arm.high"><path data-name="anchor" d="M10,10H30V30H10Z" fill="#345"/></g>
</svg>`;
    const recipe = buildMorphRecipe("arrival", {
      method: "match",
      layers: { mark: { partner: ["anchor"] } },
      keyframes: [{ offset: 0, arm: { state: "high" } }, { offset: 1, arm: { state: "low" } }],
      paints: [{ targets: ["mark"], state: "arm.low", fill: "#ff0000", span: "25%" }],
    });
    const artifact = bakeMorphArtifact({ key: "arrival", source, selection: {}, recipes: [recipe] });
    expect(artifact.status).toBe("live");
    expect(artifact.diagnostics).toEqual([]);
    expect(artifact.segments[0]!.transitions).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "morph", partner: true, overshoot: true })]));
    const mark = (offset: number) => elements(renderMorphAt(artifact, offset)).filter((e) => e.attributes["data-name"] === "mark" && !/display:none/.test(e.attributes["style"] ?? ""));
    expect(mark(1).map((e) => e.attributes["style"])).toEqual([expect.stringContaining("fill:rgba(255,0,0,1)")]);
    expect(mark(1.1).map((e) => e.attributes["style"])).toEqual([expect.stringContaining("fill:rgba(255,0,0,1)")]);
    expect(mark(1.1)[0]!.attributes["d"]).not.toBe(mark(1)[0]!.attributes["d"]);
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

  test("a pair whose fills the morph cannot blend carries on past the end whose paint its moving drawing shows, and holds the other end", () => {
    const patch = (artifact: MorphArtifact, offset: number) =>
      elements(renderMorphAt(artifact, offset)).filter((e) => e.attributes["data-name"] === "patch" && !/display:none/.test(e.attributes["style"] ?? ""));
    const fillOf = (e: Element) => /(?:^|;)fill:([^;]+)/.exec(e.attributes["style"] ?? "")?.[1] ?? e.attributes["fill"];
    const resting = bakeMorphArtifact({ source: gradientPortrait(), selection: {}, recipes: [paintBlink({}, ["open", "closed"])], key: "patch-rest" });
    expect(resting.status).toBe("live");
    expect(patch(resting, 1).map(fillOf)).toEqual(["#0f0"]);
    expect(patch(resting, 1.2).map(fillOf)).toEqual(["#0f0"]);
    expect(patch(resting, 1.2)[0]!.attributes["d"]).not.toBe(patch(resting, 1)[0]!.attributes["d"]);
    const opened = bakeMorphArtifact({ source: gradientPortrait(), selection: {}, recipes: [paintBlink({ depth: "eyes.open" }, ["open", "closed"])], key: "patch-open" });
    expect(opened.status).toBe("live");
    expect(patch(opened, 1.2).map((e) => [e.attributes["d"], fillOf(e)])).toEqual(patch(opened, 1).map((e) => [e.attributes["d"], fillOf(e)]));
    expect(patch(opened, 1.2).map(fillOf)).toEqual(["#0f0"]);
    expect(patch(opened, -0.2)[0]!.attributes["d"]).not.toBe(patch(opened, 0)[0]!.attributes["d"]);
  });

  test("a pair whose stroke widths differ holds the end its moving drawing cannot show", () => {
    const outline = (from: string, to: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<g data-name="arm.down default"><path data-name="outline" d="M10,10H30V30H10Z" ${from}/></g>
<g data-name="arm.up"><path data-name="outline" d="M10,20H30V40H10Z" ${to}/></g>
</svg>`;
    const swing = buildMorphRecipe("swing", { method: "match", depth: "arm.down", keyframes: [{ offset: 0, arm: { state: "down" } }, { offset: 1, arm: { state: "up" } }] });
    const artifact = bakeMorphArtifact({ source: outline('fill="none" stroke="#a33" stroke-width="1"', 'fill="none" stroke="#a33" stroke-width="12"'), selection: {}, recipes: [swing], key: "stroke" });
    expect(artifact.status).toBe("live");
    const shown = (offset: number) => elements(renderMorphAt(artifact, offset)).filter((e) => e.attributes["data-name"] === "outline" && !/display:none/.test(e.attributes["style"] ?? ""));
    expect(shown(1).map((e) => e.attributes["stroke-width"])).toEqual(["12"]);
    expect(shown(1.4).map((e) => [e.attributes["stroke-width"], e.attributes["d"]])).toEqual(shown(1).map((e) => [e.attributes["stroke-width"], e.attributes["d"]]));
    expect(shown(-0.4)[0]!.attributes["d"]).not.toBe(shown(0)[0]!.attributes["d"]);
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
