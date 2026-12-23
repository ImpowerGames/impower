import type { ImageInstruction } from "../../../core/types/Instruction";
import type { PictureFraming } from "../classes/messages/WriteImageMessage";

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

export interface PictureView {
  framing?: PictureFraming;
  picture: boolean;
  travelStart?: number;
  show?: ImageInstruction;
}

export const nextPictureView = (
  e: ImageInstruction,
  view: PictureView,
  framingOf: (name?: string) => PictureFraming | undefined,
): PictureView => {
  if (e.assets?.length) {
    return e.control === "show" ? { framing: framingOf(e.at), picture: true, show: e } : view;
  }
  if (e.control === "hide") {
    return { picture: view.picture };
  }
  if (e.control === "animate" && e.to && view.picture) {
    const start = e.after ?? 0;
    return start >= (view.travelStart ?? -Infinity)
      ? { picture: true, framing: framingOf(e.to), travelStart: start, ...(view.show ? { show: view.show } : {}) }
      : view;
  }
  return view;
};
