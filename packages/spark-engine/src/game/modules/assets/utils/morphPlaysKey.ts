import type { DrawAheadPicture } from "../classes/messages/DrawAheadMessage";

export const morphPlaysKey = (content: DrawAheadPicture["content"]): string =>
  (content.morph?.plays ?? []).map(({ layer, ref }) => `${layer}:${ref.key}`).join("+");
