import {
  cssTrim,
  formatColor,
  isColorKeyword,
  isHexColor,
  readAlpha,
  readColor,
  type ReadColor,
} from "../compiler/syntax/color";
import type { MorphColor } from "./types";

export {
  cssTrim,
  formatColor,
  isColorKeyword,
  isHexColor,
  readAlpha,
  readColor,
  type ReadColor,
};

export function readEntryColor(value: unknown): MorphColor | undefined {
  if (typeof value !== "string") return undefined;
  const read = readColor(value);
  return read?.kind === "color" ? read.color : undefined;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function blendColor(from: MorphColor, to: MorphColor, t: number): MorphColor {
  const alpha = lerp(from[3], to[3], t);
  if (alpha <= 0) return [lerp(from[0], to[0], t), lerp(from[1], to[1], t), lerp(from[2], to[2], t), 0];
  const channel = (i: number) => lerp(from[i]! * from[3], to[i]! * to[3], t) / alpha;
  return [channel(0), channel(1), channel(2), alpha];
}
