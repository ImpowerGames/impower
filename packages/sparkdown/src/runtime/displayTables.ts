import { DISPLAY_CUE_FIELDS } from "../display/displayCue";
import { scanned } from "../display/displayStyle";
import { codeWrittenTags, equalsInColonTags } from "../display/storyTags";
import { ObjectValue, StringValue } from "./Value";

export function scannedTable<T>(payload: T): T | ObjectValue {
  const text =
    payload instanceof ObjectValue ? payload.value?.get("text") : undefined;
  if (!(text instanceof StringValue) || !text.value) return payload;
  return new ObjectValue(
    new Map((payload as ObjectValue).value).set(
      "text",
      new StringValue(scanned(text.value)),
    ),
  );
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
