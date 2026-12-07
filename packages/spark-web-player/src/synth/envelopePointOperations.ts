import {
  envelopePointIndex,
  envelopePointLevel,
  envelopePointStops,
} from "@impower/spark-engine/src/game/modules/audio/utils/synthesizeSound";
import type { SynthFieldSources, SynthSetValue } from "@impower/sparkdown/src/compiler/utils/synthFieldSources";
import { valueAt, type SynthChange } from "./synthFieldOperations";

export const POINTS_PATH = "envelope.points";

export type PointKey = "time" | "level";

export type EnvelopePoint = Record<string, unknown>;

const PATH = POINTS_PATH.split(".");

const STAGES = ["offset", "attack", "decay", "sustain", "release"] as const;

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const round = (value: number) => +value.toFixed(6);

const significant = (value: number) => +value.toPrecision(12);

export function envelopePoints(synth: unknown): EnvelopePoint[] {
  const points = valueAt(synth, POINTS_PATH);
  return Array.isArray(points)
    ? points.map((point) => (point != null && typeof point === "object" && !Array.isArray(point) ? point as EnvelopePoint : {}))
    : [];
}

export function pointsWritten(fields: SynthFieldSources | undefined) {
  return fields?.[POINTS_PATH] != null;
}

function setValue(value: unknown): SynthSetValue | undefined {
  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const items = value.map(setValue);
    return items.every((item) => item !== undefined) ? items as SynthSetValue[] : undefined;
  }
  if (value == null || typeof value !== "object") return undefined;
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
    const written = setValue(item);
    return written === undefined ? [] : [[key, written]];
  }));
}

function written(points: EnvelopePoint[]): SynthSetValue {
  return points.map((point) => {
    const ordered = ["time", "level", ...Object.keys(point).filter((key) => key !== "time" && key !== "level")];
    return Object.fromEntries(ordered.flatMap((key) => {
      const value = setValue(point[key]);
      return value === undefined ? [] : [[key, value]];
    }));
  });
}

export function setEnvelopePoint(
  points: EnvelopePoint[],
  local: boolean,
  index: number,
  key: PointKey,
  entered: number,
): SynthChange {
  const value = significant(entered);
  const next = points.map((point, i) => (i === index ? { ...point, [key]: value } : point));
  return {
    label: `Change envelope point ${index + 1} ${key}`,
    operations: local
      ? [{ kind: "set", path: [...PATH, String(index), key], value }]
      : [{ kind: "set", path: PATH, value: written(next) }],
    values: { [POINTS_PATH]: next },
  };
}

export function nextEnvelopePoint(envelope: unknown, points: EnvelopePoint[], maxTime: number) {
  const curve = envelopePointStops(points);
  let time = 0;
  let level = 1;
  if (curve?.length) {
    const length = Math.min(maxTime, Math.max(0, STAGES.reduce((sum, stage) => {
      const value = valueAt(envelope, stage);
      return sum + (isNumber(value) ? value : 0);
    }, 0)));
    const stops = [0, ...curve.map((point) => point.at).filter((at) => at > 0 && at < length), length];
    let widest = 0;
    for (let i = 1; i < stops.length; i++) {
      const gap = stops[i]! - stops[i - 1]!;
      if (gap > widest) {
        widest = gap;
        time = round(stops[i - 1]! + gap / 2);
      }
    }
    level = significant(envelopePointLevel(curve, envelopePointIndex(curve, time), time));
  }
  const after = points.findIndex((point) => isNumber(point["time"]) && point["time"] > time);
  return { index: after < 0 ? points.length : after, point: { time, level } };
}

export function addEnvelopePoint(
  envelope: unknown,
  points: EnvelopePoint[],
  local: boolean,
  maxTime: number,
): SynthChange & { index: number } {
  const { index, point } = nextEnvelopePoint(envelope, points, maxTime);
  const next = [...points.slice(0, index), point, ...points.slice(index)];
  return {
    index,
    label: "Add envelope point",
    operations: local
      ? [{ kind: "insert", path: PATH, index, value: point }]
      : [{ kind: "set", path: PATH, value: written(next) }],
    values: { [POINTS_PATH]: next },
  };
}

export function removeEnvelopePoint(points: EnvelopePoint[], local: boolean, index: number): SynthChange {
  const next = points.filter((_, i) => i !== index);
  return {
    label: `Remove envelope point ${index + 1}`,
    operations: local
      ? [{ kind: "reset", path: [...PATH, String(index)] }]
      : [{ kind: "set", path: PATH, value: written(next) }],
    values: { [POINTS_PATH]: (local && !next.length ? undefined : next) },
  };
}
