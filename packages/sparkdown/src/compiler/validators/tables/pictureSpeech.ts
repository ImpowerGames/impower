import { resolvePictureLook } from "../../../morph/look";
import type { DerivedTable, ProjectReadView } from "../contracts";
import { MORPH_CHANNEL_ENTRY, sameStrings } from "../inputTables";
import { contextRecord, morphChannelRecord } from "../projectRecords";

export const PICTURE_TYPES = ["filtered_image", "layered_image", "image"] as const;

export type PictureKey = readonly [type: (typeof PICTURE_TYPES)[number], name: string];

export const pictureNamed = (read: ProjectReadView, name: string): PictureKey | undefined => {
  const type = PICTURE_TYPES.find((candidate) => read.has(candidate, name));
  return type && [type, name];
};

export const SPEECH_MORPH: DerivedTable<string, boolean> = {
  name: "speechMorph",
  compute: (name, read) => read.get(MORPH_CHANNEL_ENTRY, ["speech", name]) !== undefined,
};

export const PICTURE_SPEECH: DerivedTable<PictureKey, readonly string[]> = {
  name: "pictureSpeech",
  compute: ([type, name], read) =>
    resolvePictureLook(contextRecord(read), morphChannelRecord(read), read.entry(type, name)).speech,
  equal: sameStrings,
};
