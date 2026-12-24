import { expect, test } from "vitest";
import { bakeMorphArtifact } from "@impower/sparkdown/src/morph/bake";
import { buildMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import type { MorphArtifact } from "@impower/sparkdown/src/morph/types";
import { MorphLayer } from "../../src/app/morph/MorphPlayback";

const art = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <g data-name="arm.down default"><path data-name="arm" d="M5,10H25V30H5Z"/></g>
  <g data-name="arm.up"><path data-name="arm" d="M5,20H25V40H5Z"/></g>
  <g data-name="mouth.smile default"><path data-name="mouth" d="M50,10H70V30H50Z"/></g>
  <g data-name="mouth.frown"><path data-name="mouth" d="M50,20H70V40H50Z"/></g>
</svg>`;

function plan(plays: {group: string; from: string; to: string; easing: string}[], frameRate: number, budget = Infinity) {
  const recipes = plays.map(({group, from, to}) => buildMorphRecipe(group, {
    method: "match",
    keyframes: [{offset: 0, [group]: {state: from}}, {offset: 1, [group]: {state: to}}],
  }));
  const artifact = bakeMorphArtifact({ key: "review-budget", source: art, selection: {}, recipes });
  expect(artifact.status).toBe("live");
  expect(Object.keys(artifact.groups)).toHaveLength(plays.length);

  const subject = Object.assign(Object.create(MorphLayer.prototype), {
    forecast: 0,
    playback: {frameBytes: () => 0, frameBudget: () => budget},
  }) as {
    planPoses(
      owner: {plays: {play: {morph: string; timing: {duration: number; trigger: "appear"; easing: string; frame_rate: number}}}[]},
      artifact: MorphArtifact,
      size: {width: number; height: number},
    ): {grids: number[]; frames: Map<string, {offsets: Record<string, number>}>};
  };
  const owner = { plays: plays.map(({group, easing}) => ({
    play: {morph: group, timing: {duration: 1, trigger: "appear" as const, easing, frame_rate: frameRate}},
  })) };
  return subject.planPoses(owner, artifact, {width: 1, height: 1});
}

const arm = {group: "arm", from: "down", to: "up", easing: "linear"};
const mouth = {group: "mouth", from: "smile", to: "frown", easing: "linear"};

test("an overshooting play is shrunk before an ordinary play beside it, which keeps main's grid", () => {
  expect(plan([arm, mouth], 14).grids).toEqual([14, 14]);
  const mixed = plan([{...arm, easing: "linear(0, 1.4 51%, 1)"}, mouth], 14);
  expect(mixed.grids[1]).toBe(14);
  expect(mixed.grids[0]).toBeGreaterThan(0);
  expect(mixed.grids[0]).toBeLessThan(14);
  expect(mixed.frames.size).toBeLessThanOrEqual(256);
});

const mouthOffsets = (result: ReturnType<typeof plan>) =>
  [...new Set([...result.frames.values()].map((frame) => frame.offsets["mouth"]).filter((offset): offset is number => offset !== undefined))].sort((a, b) => a - b);

test.each([Infinity, 100, 40])("an ordinary play beside a dense overshooting one keeps the grid main gives it alone, with a budget of %s bytes", (budget) => {
  const dense = {...arm, easing: `linear(${Array.from({length: 120}, (_, index) => String(index / 93.75)).join(", ")}, 1)`};
  const alone = plan([mouth], 14, budget);
  expect(alone.grids[0]).toBeGreaterThan(0);
  const mixed = plan([dense, mouth], 14, budget);
  expect(mixed.grids[1]).toBe(alone.grids[0]);
  expect(mouthOffsets(mixed)).toEqual(mouthOffsets(alone));
});

test("a dense linear easing still needs some drawable poses under the cap", () => {
  const stops = Array.from({length: 257}, (_, index) => String(index / 200));
  const easing = `linear(${stops.join(", ")}, 1)`;
  const result = plan([{...arm, easing}], 24);
  expect(result.frames.size).toBeGreaterThan(0);
  expect(result.frames.size).toBeLessThanOrEqual(256);
});
