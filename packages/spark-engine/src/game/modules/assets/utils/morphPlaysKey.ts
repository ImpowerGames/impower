import type { DrawAheadPicture } from "../classes/messages/DrawAheadMessage";

export const morphPlaysKey = (content: DrawAheadPicture["content"]): string =>
  JSON.stringify(
    (content.morph?.plays ?? []).map(({ layer, ref, picture }) => [
      layer,
      ref.key,
      picture?.files.map((file) => file.plays?.map((play) => play.ref.key) ?? []) ?? [],
    ]),
  );
