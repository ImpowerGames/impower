import type { Element } from "../classes/helpers/Element";
import type { StyleImageRecord } from "../state/UIStateStore";
import type { ImageState } from "../types/ImageState";

export const drawnPicture = (picture: string | undefined): string | undefined =>
  picture && picture !== "none" ? picture : undefined;

export const showOf = (picture: string): ImageState => ({ control: "show", assets: [picture], speaker: "" });

export const styleImageRecordsByPlace = (
  records: Readonly<Record<string, StyleImageRecord>>,
  places: ReadonlyMap<Element, string>,
): Record<string, StyleImageRecord> => {
  const byPlace = new Map<string, Element>();
  const placedIds = new Set<string>();
  for (const [element, at] of places) {
    byPlace.set(at, element);
    placedIds.add(element.id);
  }
  const adopted: Record<string, StyleImageRecord> = {};
  const unplaced: [string, StyleImageRecord][] = [];
  for (const [key, record] of Object.entries(records)) {
    const element = record.at !== undefined ? byPlace.get(record.at) : undefined;
    if (element) {
      adopted[element.id] = record;
    } else if (record.at === undefined || !placedIds.has(key)) {
      unplaced.push([key, record]);
    }
  }
  for (const [key, record] of unplaced) {
    adopted[key] ??= record;
  }
  return adopted;
};

export const styleImageRecordsReported = (
  records: Readonly<Record<string, StyleImageRecord>> | undefined,
  reports: ReadonlyMap<string, StyleImageRecord | undefined>,
  picture: (record: StyleImageRecord | undefined) => string,
): Record<string, StyleImageRecord> => {
  const styleImage = { ...records };
  for (const [id, record] of reports) {
    const carried = styleImage[id];
    if (carried && picture(carried) === picture(record)) {
      continue;
    }
    if (record) {
      styleImage[id] = structuredClone(record);
    } else {
      delete styleImage[id];
    }
  }
  return styleImage;
};
