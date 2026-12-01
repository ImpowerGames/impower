import { own } from "./own";

export type MorphEasing = (x: number) => number;

export interface MorphEasingRange {
  min: number;
  max: number;
}

interface Curve {
  ease: MorphEasing;
  reach: (position: number) => number;
  range: MorphEasingRange;
  values: readonly number[];
  turns: readonly number[];
  jumps?: number;
}

const rangeOf = (values: readonly number[]): MorphEasingRange => ({ min: Math.min(...values), max: Math.max(...values) });

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

const doubleView = new Float64Array(1);
const bitsView = new BigInt64Array(doubleView.buffer);

function previousDouble(value: number): number {
  if (!(value > 0)) return value;
  doubleView[0] = value;
  bitsView[0]! -= 1n;
  return doubleView[0]!;
}

function firstAtOrPast(reaches: (v: number) => boolean, turns: readonly number[]): number {
  if (reaches(0)) return 0;
  const bounds = [...new Set([0, ...turns.filter((v) => v > 0 && v < 1), 1])].sort((a, b) => a - b);
  for (let i = 1; i < bounds.length; i++) {
    let lo = bounds[i - 1]!;
    const end = bounds[i]!;
    const before = previousDouble(end);
    const top = before > lo && reaches(before) ? before : reaches(end) ? end : undefined;
    if (top === undefined) continue;
    let hi = top;
    for (;;) {
      const mid = (lo + hi) / 2;
      if (mid <= lo || mid >= hi) return hi;
      if (reaches(mid)) hi = mid;
      else lo = mid;
    }
  }
  return 1;
}

const byInput = (ease: MorphEasing, turns: readonly number[], values: readonly number[] = []): Curve => ({
  ease,
  reach: (position) => firstAtOrPast((x) => clamp01(ease(x)) >= position, turns),
  range: rangeOf([ease(0), ease(1), ...values]),
  values: [ease(0), ease(1), ...values],
  turns,
});

const linear: Curve = byInput((x) => x, []);

function cubicBezier(x1: number, y1: number, x2: number, y2: number): Curve {
  if (x1 === y1 && x2 === y2) return linear;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const [qa, qb, qc] = [3 * ay, 2 * by, cy];
  const finite = [ay, by, cy, qa, qb].every(Number.isFinite);
  const sampleY = finite
    ? (t: number) => ((ay * t + by) * t + cy) * t
    : (t: number) => 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t;
  const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  const solve = (x: number) => {
    let t = x;
    for (let i = 0; i < 8; i++) {
      const error = sampleX(t) - x;
      if (Math.abs(error) < 1e-7) return t;
      const slope = slopeX(t);
      if (Math.abs(slope) < 1e-6) break;
      t -= error / slope;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 64 && hi - lo > 1e-9; i++) {
      if (sampleX(t) < x) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return t;
  };
  const quadratic = (qa: number, qb: number, qc: number): number[] | undefined => {
    if (qa === 0) return qb === 0 ? [] : [-qc / qb];
    const d = qb * qb - 4 * qa * qc;
    if (!Number.isFinite(d)) return undefined;
    if (d < 0) return [];
    const q = -0.5 * (qb + (qb < 0 ? -1 : 1) * Math.sqrt(d));
    return q === 0 ? [0] : [q / qa, qc / q];
  };
  const scale = Math.max(Math.abs(qa), Math.abs(qb), Math.abs(qc)) || 1;
  const size = Math.max(1, Math.abs(y1), Math.abs(y2));
  const [d0, d1, d2] = [y1 / size, y2 / size - y1 / size, 1 / size - y2 / size];
  const roots = finite ? (quadratic(qa, qb, qc) ?? quadratic(qa / scale, qb / scale, qc / scale) ?? []) : (quadratic(d0 - 2 * d1 + d2, 2 * (d1 - d0), d0) ?? []);
  const turning = roots.filter((t) => t > 0 && t < 1);
  return {
    ease: (x) => (x <= 0 ? 0 : x >= 1 ? 1 : sampleY(solve(x))),
    reach: (position) => sampleX(firstAtOrPast((t) => sampleY(t) >= position, roots)),
    range: rangeOf([0, 1, ...turning.map(sampleY)]),
    values: [0, 1, ...turning.map(sampleY)],
    turns: turning.map(sampleX),
  };
}

type StepPosition = "jump-start" | "jump-end" | "jump-none" | "jump-both";

function steps(count: number, position: StepPosition): Curve {
  const jumps = position === "jump-none" ? count - 1 : position === "jump-both" ? count + 1 : count;
  const leading = position === "jump-start" || position === "jump-both";
  const curve = byInput((x) => {
    let step = Math.floor(x * count) + (leading ? 1 : 0);
    if (step < 0) step = 0;
    if (step > jumps) step = jumps;
    return step / jumps;
  }, []);
  return { ...curve, jumps };
}

function linearStops(args: string[]): Curve | undefined {
  const points: { output: number; input?: number }[] = [];
  for (const arg of args) {
    const [output, ...inputs] = arg.trim().split(/\s+/);
    const value = Number(output);
    if (!Number.isFinite(value)) return undefined;
    if (inputs.length === 0) points.push({ output: value });
    for (const input of inputs) points.push({ output: value, input: Number.parseFloat(input) / 100 });
  }
  if (points.length < 2) return undefined;
  if (points[0]!.input === undefined) points[0]!.input = 0;
  if (points[points.length - 1]!.input === undefined) points[points.length - 1]!.input = 1;
  let largest = -Infinity;
  for (const point of points) {
    if (point.input === undefined) continue;
    point.input = Math.max(point.input, largest);
    largest = point.input;
  }
  for (let i = 1; i < points.length; i++) {
    if (points[i]!.input !== undefined) continue;
    let j = i;
    while (points[j]!.input === undefined) j++;
    const start = points[i - 1]!.input!;
    const end = points[j]!.input!;
    for (let k = i; k < j; k++) points[k]!.input = start + ((end - start) * (k - i + 1)) / (j - i + 1);
    i = j;
  }
  const placed = points as { output: number; input: number }[];
  const ease: MorphEasing = (x) => {
    let i = placed.length - 2;
    while (i > 0 && placed[i]!.input > x) i--;
    const a = placed[i]!;
    const b = placed[i + 1]!;
    if (b.input === a.input) return x < b.input ? a.output : b.output;
    const span = b.output - a.output;
    const product = span * (x - a.input);
    if (Number.isFinite(product)) return a.output + product / (b.input - a.input);
    const share = (x - a.input) / (b.input - a.input);
    return Number.isFinite(span) ? a.output + span * share : a.output * (1 - share) + b.output * share;
  };
  const inside = placed.filter((point) => point.input > 0 && point.input <= 1);
  return byInput(
    ease,
    placed.map((point) => point.input),
    inside.flatMap((point, i) => (i > 0 && inside[i - 1]!.input === point.input ? [] : [point.output, ease(point.input)])),
  );
}

const NAMED: Record<string, Curve> = {
  linear,
  ease: cubicBezier(0.25, 0.1, 0.25, 1),
  "ease-in": cubicBezier(0.42, 0, 1, 1),
  "ease-out": cubicBezier(0, 0, 0.58, 1),
  "ease-in-out": cubicBezier(0.42, 0, 0.58, 1),
  "step-start": steps(1, "jump-start"),
  "step-end": steps(1, "jump-end"),
};

const cache = new Map<string, Curve | undefined>();

function curve(text: string): Curve | undefined {
  const key = text.trim();
  if (cache.has(key)) return cache.get(key);
  const parsed = parse(key);
  if (cache.size >= 64) cache.clear();
  cache.set(key, parsed);
  return parsed;
}

export function parseMorphEasing(text: string): MorphEasing | undefined {
  return curve(text)?.ease;
}

export function morphEasingJumps(text: string): number | undefined {
  return curve(text)?.jumps;
}

export function morphEasingRange(text: string): MorphEasingRange {
  return (curve(text) ?? linear).range;
}

export function morphEasingValues(text: string): readonly number[] {
  return (curve(text) ?? linear).values;
}

const RESUME_STEPS = 1000;

function lastAtOrBelow(ease: MorphEasing, offset: number): { position: number; value: number } {
  const eased = (position: number) => clamp01(ease(position));
  let below = -1;
  for (let i = RESUME_STEPS; i >= 0; i -= 1) {
    if (eased(i / RESUME_STEPS) <= offset) {
      below = i;
      break;
    }
  }
  if (below < 0) return { position: 0, value: eased(0) };
  if (below === RESUME_STEPS) return { position: 1, value: eased(1) };
  let lo = below / RESUME_STEPS;
  let hi = (below + 1) / RESUME_STEPS;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (eased(mid) <= offset) lo = mid;
    else hi = mid;
  }
  return { position: lo, value: eased(lo) };
}

export function morphEasingResume(text: string, offset: number): { position: number; value: number } {
  const { ease, range, turns } = curve(text) ?? linear;
  if (range.min >= 0 && range.max <= 1) return lastAtOrBelow(ease, offset);
  const found = resumeBeyond(ease, range, turns, offset);
  return found.position > 1 - 1 / RESUME_STEPS && offset !== 1 ? { position: 0, value: ease(0) } : found;
}

function resumeBeyond(ease: MorphEasing, range: MorphEasingRange, turns: readonly number[], offset: number): { position: number; value: number } {
  const target = Math.max(range.min, Math.min(range.max, offset));
  const above = target > 1;
  const beyond = (position: number) => (above ? ease(position) >= target : ease(position) <= target);
  const uniform = Array.from({ length: RESUME_STEPS + 1 }, (_, i) => i / RESUME_STEPS);
  const stops = turns.filter((x) => x > 0 && x <= 1);
  const places = [...new Set([...uniform, ...stops.filter((x) => x < 1), ...stops.map(previousDouble)])].sort((a, b) => a - b);
  let found = -1;
  for (let i = places.length - 1; i >= 0; i -= 1) {
    if (beyond(places[i]!)) {
      found = i;
      break;
    }
  }
  if (found < 0) {
    const nearest = places.reduce((best, place) => ((above ? ease(place) > ease(best) : ease(place) < ease(best)) ? place : best), places[0]!);
    return { position: nearest, value: ease(nearest) };
  }
  if (found === places.length - 1) return { position: 1, value: ease(1) };
  let lo = places[found]!;
  let hi = places[found + 1]!;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (beyond(mid)) lo = mid;
    else hi = mid;
  }
  return { position: lo, value: ease(lo) };
}

export function firstMorphEasingReach(text: string, position: number): number {
  if (position <= 0) return 0;
  if (position >= 1) return 1;
  return (curve(text) ?? linear).reach(position);
}

function parse(text: string): Curve | undefined {
  const named = own(NAMED, text);
  if (named) return named;
  const call = /^([a-z-]+)\((.*)\)$/i.exec(text);
  if (!call) return undefined;
  const fn = call[1]!.toLowerCase();
  const args = call[2]!.split(",").map((a) => a.trim());
  if (fn === "cubic-bezier") {
    const n = args.map(Number);
    if (n.length !== 4 || !n.every(Number.isFinite) || n[0]! < 0 || n[0]! > 1 || n[2]! < 0 || n[2]! > 1) return undefined;
    return cubicBezier(n[0]!, n[1]!, n[2]!, n[3]!);
  }
  if (fn === "steps") {
    const count = Number(args[0]);
    if (!Number.isInteger(count) || count < 1 || args.length > 2) return undefined;
    const written = args[1] ?? "end";
    const position: StepPosition | undefined =
      written === "start" ? "jump-start" : written === "end" ? "jump-end" : (["jump-start", "jump-end", "jump-none", "jump-both"] as const).find((p) => p === written);
    if (!position || (position === "jump-none" && count < 2)) return undefined;
    return steps(count, position);
  }
  if (fn === "linear") return linearStops(args);
  return undefined;
}
