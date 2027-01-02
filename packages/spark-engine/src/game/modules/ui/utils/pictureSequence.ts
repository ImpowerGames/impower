import type { ImageInstruction } from "../../../core/types/Instruction";
import type { PictureFraming } from "../classes/messages/WriteImageMessage";
import type { ImageState } from "../types/ImageState";
import { startsLast, travelStart } from "./pictureTravels";

const lastControls = (events: readonly ImageState[] | undefined) => ({
  picture: events?.findLast((e) => e.assets?.length)?.control,
  layer: events?.findLast((e) => !e.assets?.length && e.control !== "animate")?.control,
});

export const pictureShown = (events: readonly ImageState[] | undefined): boolean => {
  const { picture, layer } = lastControls(events);
  return picture === "show" && layer !== "hide";
};

export interface ReachedPictures<T> {
  shown: ReadonlySet<T>;
  hidden: ReadonlySet<T>;
}

export const reachedPictures = <T>(
  image: Readonly<Record<string, readonly ImageState[]>> | undefined,
  reached: (target: string) => readonly T[],
): ReachedPictures<T> => {
  const pictured = new Set<T>();
  const hidden = new Set<T>();
  for (const [target, events] of Object.entries(image ?? {})) {
    const { picture, layer } = lastControls(events);
    if (!picture && !layer) {
      continue;
    }
    for (const holder of reached(target)) {
      if (picture === "show") {
        pictured.add(holder);
      } else if (picture) {
        pictured.delete(holder);
      }
      if (picture === "hide" || layer === "hide") {
        hidden.add(holder);
      } else {
        hidden.delete(holder);
      }
    }
  }
  return { shown: new Set([...pictured].filter((holder) => !hidden.has(holder))), hidden };
};

export const onlyAnimates = (sequence: readonly ImageInstruction[] | null): boolean =>
  Boolean(sequence?.length && sequence.every((e) => e.control === "animate" && !e.assets?.length));

export const hidesPicture = (e: ImageInstruction): boolean => e.control === "hide" && !e.assets?.length;

export const pictureHide = (
  sequence: readonly ImageInstruction[],
  timed: (e: ImageInstruction) => boolean,
): "plain" | "timed" | undefined => {
  let hide: "plain" | "timed" | undefined;
  for (const e of sequence) {
    if (e.control === "show") {
      hide = undefined;
    } else if (hidesPicture(e)) {
      hide = timed(e) ? "timed" : "plain";
    }
  }
  return hide;
};

export interface PicturePart {
  sequence: ImageInstruction[];
  startsWithLine: boolean;
}

const heldPlace = ({ control, with: entries }: ImageInstruction): ImageInstruction => ({
  control,
  ...(entries ? { with: entries } : {}),
  place: "hold",
});

export const pictureParts = (sequence: ImageInstruction[], instant: boolean): PicturePart[] => {
  if (instant) {
    return [{ sequence, startsWithLine: false }];
  }
  const last = sequence.findLastIndex((e) => e.startsWithLine);
  const opening = sequence.slice(0, last + 1);
  const parts = [
    { sequence: opening.map((e) => (e.startsWithLine ? e : heldPlace(e))), startsWithLine: true },
    {
      sequence: [
        ...opening.filter((e) => !e.startsWithLine).map((e): ImageInstruction => ({ ...e, place: "take" })),
        ...sequence.slice(last + 1),
      ],
      startsWithLine: false,
    },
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
    return startsLast(e, view.travelStart)
      ? { picture: true, framing: framingOf(e.to), travelStart: travelStart(e), ...(view.show ? { show: view.show } : {}) }
      : view;
  }
  return view;
};
