import type { ImageInstruction } from "../../../core/types/Instruction";

export const pictureHide = (
  sequence: readonly ImageInstruction[],
  timed: (e: ImageInstruction) => boolean,
): "plain" | "timed" | undefined => {
  let hide: "plain" | "timed" | undefined;
  for (const e of sequence) {
    if (e.control === "show" && e.assets?.length) {
      hide = undefined;
    } else if (e.control === "hide" && !e.assets?.length) {
      hide = timed(e) ? "timed" : "plain";
    }
  }
  return hide;
};

export interface PicturePart {
  sequence: ImageInstruction[];
  startsWithLine: boolean;
}

export const pictureParts = (sequence: ImageInstruction[], instant: boolean): PicturePart[] => {
  if (instant) {
    return [{ sequence, startsWithLine: false }];
  }
  const parts = [
    { sequence: sequence.filter((e) => e.startsWithLine), startsWithLine: true },
    { sequence: sequence.filter((e) => !e.startsWithLine), startsWithLine: false },
  ].filter((part) => part.sequence.length > 0);
  return parts.length > 0 ? parts : [{ sequence, startsWithLine: false }];
};
