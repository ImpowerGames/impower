import type { EnvelopePoint } from "../types/Synth";

export function normalizeEnvelopePoints(points: unknown): EnvelopePoint[] | undefined {
  if (!Array.isArray(points) || !points.length) return undefined;
  return points
    .filter((point): point is EnvelopePoint => Number.isFinite(point?.time) && Number.isFinite(point?.level))
    .map((point) => ({ time: Math.max(0, point.time), level: Math.min(1, Math.max(0, point.level)) }))
    .sort((a, b) => a.time - b.time);
}

export function envelopePointLevel(points: readonly EnvelopePoint[], time: number): number {
  let index = 0;
  while (index + 1 < points.length && points[index + 1]!.time <= time) index++;
  const point = points[index]!;
  const next = points[index + 1];
  if (!next || time <= point.time) return point.level;
  const t = (time - point.time) / (next.time - point.time);
  return point.level * (1 - t) + next.level * t;
}
