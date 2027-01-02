import type { DrawAheadPicture } from "../classes/messages/DrawAheadMessage";

export const drawsOnCanvas = ({ video, morph, pictures }: DrawAheadPicture["content"]): boolean =>
  !video && (!!morph || (pictures?.length ?? 0) > 0);
