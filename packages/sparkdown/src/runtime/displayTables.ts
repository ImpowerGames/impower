import {
  DISPLAY_CUE_FIELDS,
  DISPLAY_CUE_PLAYED_COPIES,
  DISPLAY_CUE_TEXT_FIELDS,
} from "../display/displayCue";
import { scanned } from "../display/displayStyle";
import { codeWrittenTags, equalsInColonTags } from "../display/storyTags";
import { ObjectValue, StringValue } from "./Value";

export function scannedTable<T>(payload: T): T | ObjectValue {
  const mapped = mapTableText(payload, scanned);
  if (!(mapped instanceof ObjectValue) || !mapped.value) return mapped;
  const cue = mapped.value.get("cue");
  const character = mapped.value.get("character");
  const scannedCue =
    cue instanceof ObjectValue
      ? withoutPlayedCopies(mapTableText(cue, scanned, DISPLAY_CUE_TEXT_FIELDS))
      : character instanceof StringValue && character.value
        ? new ObjectValue(
            new Map([["name", new StringValue(scanned(character.value))]]),
          )
        : cue;
  return scannedCue === cue || !scannedCue
    ? mapped
    : new ObjectValue(new Map(mapped.value).set("cue", scannedCue));
}

function withoutPlayedCopies(cue: ObjectValue): ObjectValue {
  const copies: readonly unknown[] = DISPLAY_CUE_PLAYED_COPIES;
  if (!cue.value || ![...cue.value.keys()].some((key) => copies.includes(key))) return cue;
  return new ObjectValue(new Map([...cue.value].filter(([key]) => !copies.includes(key))));
}

export function equalsInColonTagsInTable<T>(payload: T): T | ObjectValue {
  const mapped = mapTableText(payload, equalsInColonTags);
  if (!(mapped instanceof ObjectValue)) return mapped;
  const cue = mapped.value?.get("cue");
  const coded = mapTableText(cue, equalsInColonTags, DISPLAY_CUE_FIELDS);
  return coded instanceof ObjectValue && coded !== cue
    ? new ObjectValue(new Map(mapped.value).set("cue", coded))
    : mapped;
}

export function codeWrittenTagsInTable<T>(payload: T): T | ObjectValue {
  return mapTableText(payload, codeWrittenTags);
}

function mapTableText<T>(
  payload: T,
  map: (text: string) => string,
  fields: readonly string[] = ["text"],
): T | ObjectValue {
  if (!(payload instanceof ObjectValue) || !payload.value) return payload;
  let entries: Map<any, any> | undefined;
  for (const field of fields) {
    const text = payload.value.get(field);
    if (!(text instanceof StringValue) || !text.value) continue;
    const coded = map(text.value);
    if (coded === text.value) continue;
    entries ??= new Map(payload.value);
    entries.set(field, new StringValue(coded));
  }
  return entries ? new ObjectValue(entries) : payload;
}
