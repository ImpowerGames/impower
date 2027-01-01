import type { ImageInstruction } from "../../../core/types/Instruction";
import type { ImageState } from "../types/ImageState";
import { startsLast, travelStart } from "./pictureTravels";

export const recordPictures = (previous: ImageState[], sequence: readonly ImageInstruction[]): ImageState[] => {
  let state = previous;
  let latest: number | undefined;
  for (const event of sequence) {
    const targetingContent = Boolean(event.assets?.length);
    if (!targetingContent && event.control === "animate" && event.to) {
      const shown = state.findLast((e) => e.control === "show" && e.assets?.length);
      if (shown && startsLast(event, latest)) {
        shown.at = event.to;
        latest = travelStart(event);
      }
      if (!event.with) {
        continue;
      }
    }
    if (targetingContent) {
      if (event.control === "show") {
        latest = undefined;
        state = state.filter(
          (e) => !(e.control === "hide" && !e.assets?.length),
        );
        state = state.filter((e) => !e.assets?.length);
      }
      state.push({
        control: event.control,
        with: event.with,
        assets: event.assets,
        over: 0,
        ...(event.control === "show" && event.at ? { at: event.at } : {}),
        ...(event.morph ? { morph: event.morph } : {}),
        ...(event.speaker !== undefined ? { speaker: event.speaker } : {}),
        ...(event.loop ? { loop: true } : {}),
        ...(event.once ? { once: true } : {}),
        ...(event.mute ? { mute: true } : {}),
      });
    } else {
      if (event.control === "hide") {
        latest = undefined;
        for (const e of state) {
          delete e.at;
        }
      }
      if (event.control !== "animate") {
        state = state.filter((e) => e.assets?.length || e.control === "animate");
      }
      state.push({
        control: event.control,
        with: event.with,
        over: 0,
      });
    }
  }
  return state;
};

export const shownPicture = <E extends ImageInstruction>(events: readonly E[]): E | undefined => {
  let shown: E | undefined;
  for (const event of events) {
    if (event.assets?.length) {
      if (event.control === "show") {
        shown = event;
      }
    } else if (event.control === "hide") {
      shown = undefined;
    }
  }
  return shown?.assets?.length ? shown : undefined;
};
