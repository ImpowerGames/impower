import { describe, expect, test } from "vitest";
import { bakeMorphArtifact } from "@impower/sparkdown/src/morph/bake";
import { buildMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import type { MorphArtifact } from "@impower/sparkdown/src/morph/types";
import { MorphLayer } from "../../src/app/morph/MorphPlayback";

const art = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <g data-name="rim.wide default"><path data-name="rim" d="M5,10H25V30H5Z"/></g>
  <g data-name="rim.tucked"><path data-name="rim" d="M5,20H25V40H5Z"/></g>
</svg>`;

type Timing = { duration: number; trigger: "change"; easing: string; frame_rate?: number };

const plan = (timing: Timing) => {
  const recipe = buildMorphRecipe("rim_in", {
    method: "match",
    keyframes: [{ offset: 0, rim: { state: "wide" } }, { offset: 1, rim: { state: "tucked" } }],
  });
  const artifact = bakeMorphArtifact({ key: "frame-rate-3095", source: art, selection: {}, recipes: [recipe] });
  expect(artifact.status).toBe("live");
  const subject = Object.assign(Object.create(MorphLayer.prototype), {
    forecast: 0,
    playback: { frameBytes: () => 0, frameBudget: () => Infinity },
  }) as {
    planPoses(
      owner: { plays: { play: { morph: string; timing: Timing } }[] },
      artifact: MorphArtifact,
      size: { width: number; height: number },
    ): { grids: number[]; frames: Map<string, { offsets: Record<string, number> }> };
  };
  const set = subject.planPoses({ plays: [{ play: { morph: "rim_in", timing } }] }, artifact, { width: 1, height: 1 });
  const between = [...set.frames.values()]
    .map((frame) => frame.offsets["rim_in"]!)
    .filter((offset) => offset > 0 && offset < 1)
    .sort((a, b) => a - b);
  return { grid: set.grids[0], between };
};

const fast = { duration: 0.04, trigger: "change" as const, easing: "linear" };

describe("a morph's poses are planned at its own `frame_rate` (#3095)", () => {
  test("a 0.04 s change morph with no `frame_rate` is planned at 60, with a pose between its ends", () => {
    expect(plan(fast)).toEqual({ grid: 2, between: [0.5] });
  });

  test("`frame_rate = 120` plans the same morph at 120 frames a second", () => {
    expect(plan({ ...fast, frame_rate: 120 })).toEqual({ grid: 5, between: [0.2, 0.4, 0.6, 0.8] });
  });

  test("`frame_rate = 24` leaves the same morph with no pose between its ends", () => {
    expect(plan({ ...fast, frame_rate: 24 })).toEqual({ grid: 1, between: [] });
  });

  test("two morphs on one portrait each keep their own rate", () => {
    const recipe = (name: string, group: string) =>
      buildMorphRecipe(name, {
        method: "match",
        keyframes: [{ offset: 0, [group]: { state: "a" } }, { offset: 1, [group]: { state: "b" } }],
      });
    const two = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <g data-name="rim.a default"><path data-name="rim" d="M5,10H25V30H5Z"/></g>
  <g data-name="rim.b"><path data-name="rim" d="M5,20H25V40H5Z"/></g>
  <g data-name="lid.a default"><path data-name="lid" d="M50,10H70V30H50Z"/></g>
  <g data-name="lid.b"><path data-name="lid" d="M50,20H70V40H50Z"/></g>
</svg>`;
    const artifact = bakeMorphArtifact({ key: "frame-rate-3095-two", source: two, selection: {}, recipes: [recipe("rim_in", "rim"), recipe("lid_in", "lid")] });
    expect(artifact.status).toBe("live");
    const subject = Object.assign(Object.create(MorphLayer.prototype), {
      forecast: 0,
      playback: { frameBytes: () => 0, frameBudget: () => Infinity },
    }) as { planPoses(owner: unknown, artifact: MorphArtifact, size: { width: number; height: number }): { grids: number[] } };
    const owner = {
      plays: [
        { play: { morph: "rim_in", timing: { duration: 0.1, trigger: "appear", easing: "linear", frame_rate: 100 } } },
        { play: { morph: "lid_in", timing: { duration: 0.1, trigger: "appear", easing: "linear", frame_rate: 30 } } },
      ],
    };
    expect(subject.planPoses(owner, artifact, { width: 1, height: 1 }).grids).toEqual([10, 3]);
  });
});
