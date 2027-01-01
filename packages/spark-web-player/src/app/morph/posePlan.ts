import { morphEasingJumps, morphEasingRange, morphEasingValues, parseMorphEasing, type MorphEasing } from "../../../../sparkdown/src/morph/easing";
import type { MorphTiming } from "../../../../sparkdown/src/morph/types";

export interface PosePlan {
  ease: MorphEasing;
  overshoots: boolean;
  turnsBack: boolean;
  marks: number[];
  stops: number[];
}

export interface PoseSpread {
  stops: boolean;
  turnBacks: boolean;
  turned: boolean;
}

const FINEST_STEP = 1 / 64;

const EVEN_SAMPLES = 16;

const SAME_VALUE = 1e-6;

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

const easedFrames = (ease: MorphEasing, grid: number): number[] => Array.from({ length: grid + 1 }, (_, k) => ease(k / grid));

const evenlySpaced = (ease: MorphEasing): boolean => easedFrames(ease, EVEN_SAMPLES).every((value, k) => Math.abs(value - k / EVEN_SAMPLES) < SAME_VALUE);

export function posePlan(timing: MorphTiming, overshootDrawn: boolean): PosePlan | undefined {
  const ease = parseMorphEasing(timing.easing) ?? ((x: number) => x);
  const range = morphEasingRange(timing.easing);
  const turnsBack = timing.trigger === "change";
  const holds = (timing.replay ?? []).map((replay) => replay.to);
  const overshoots = overshootDrawn && (range.min < 0 || range.max > 1);
  if (!overshoots) {
    if (morphEasingJumps(timing.easing) !== undefined || evenlySpaced(ease)) return undefined;
    return { ease: (x) => clamp01(ease(x)), overshoots, turnsBack, marks: holds.map(clamp01), stops: morphEasingValues(timing.easing).map(clamp01) };
  }
  const turned = (values: number[]) => (turnsBack ? [...values, ...values.map((value) => 1 - value)] : values);
  return { ease, overshoots, turnsBack, marks: turned([0, 1, range.min, range.max, ...holds]), stops: turned([...morphEasingValues(timing.easing)]) };
}

export function planOffsets(grid: number, plan: PosePlan, spread: PoseSpread): number[] {
  const eased = easedFrames(plan.ease, grid);
  const offsets = plan.overshoots ? overshootOffsets(eased, plan, spread) : frameOffsets(grid, eased, plan, spread);
  return offsets.filter(Number.isFinite).sort((a, b) => a - b);
}

function overshootOffsets(eased: number[], { turnsBack, marks, stops }: PosePlan, spread: PoseSpread): number[] {
  const values = turnsBack ? [...eased, ...eased.map((value) => 1 - value)] : eased;
  return [...new Set([...values, ...marks, ...(spread.stops ? stops : [])])];
}

function frameOffsets(grid: number, eased: number[], { turnsBack, marks, stops }: PosePlan, { turnBacks, turned }: PoseSpread): number[] {
  const evenStep = 1 / grid;
  const offsets = [0, 1];
  const add = (values: readonly number[], apart: number) => {
    for (const value of values) if (offsets.every((offset) => Math.abs(offset - value) > apart)) offsets.push(value);
  };
  const reflected = (values: readonly number[]) => values.map((value) => 1 - value);
  const played = (values: readonly number[]) => (turned ? reflected(values) : values);
  if (turnBacks) add(played(marks), SAME_VALUE);
  add(played(eased), Math.min(FINEST_STEP, evenStep / 2));
  if (!turnBacks) return turnsBack ? closeGaps(offsets, grid) : offsets;
  add([...played(stops), ...(turnsBack ? reflected(played(eased)) : [])], evenStep / 2);
  return offsets;
}

function closeGaps(offsets: readonly number[], grid: number): number[] {
  const poses = [...offsets].sort((a, b) => a - b);
  for (;;) {
    let widest = 1;
    let closest = 1;
    for (let i = 1; i < poses.length; i++) {
      if (poses[i]! - poses[i - 1]! > poses[widest]! - poses[widest - 1]!) widest = i;
      if (i < poses.length - 1 && poses[i + 1]! - poses[i - 1]! < poses[closest + 1]! - poses[closest - 1]!) closest = i;
    }
    const gap = poses[widest]! - poses[widest - 1]!;
    if (gap <= 1 / grid) return poses;
    const middle = poses[widest - 1]! + gap / 2;
    if (poses.length > grid) {
      const span = closest < poses.length - 1 ? poses[closest + 1]! - poses[closest - 1]! : 1;
      if (span > FINEST_STEP || span > gap / 2) return poses;
      poses.splice(closest, 1);
    }
    poses.push(middle);
    poses.sort((a, b) => a - b);
  }
}
