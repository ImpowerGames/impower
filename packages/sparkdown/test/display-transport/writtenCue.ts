import type { DisplayCue } from "../../src/display/displayCue";
import { writtenText } from "../../src/display/displayStyle";
import { ObjectValue } from "../../src/runtime/Value";

export function writtenCue(cue: Partial<DisplayCue>): string {
  const name = cue.speaker ? `${cue.name ?? ""} as ${cue.speaker}` : cue.name;
  return [
    cue.directives && writtenText(cue.directives).trimEnd(),
    name && writtenText(name),
    cue.parenthetical && writtenText(cue.parenthetical),
    cue.variant && `[${cue.variant}]`,
  ]
    .filter(Boolean)
    .join(" ");
}

export function cueTableFields(table: ObjectValue): Partial<DisplayCue> | undefined {
  const cue = table.value?.get("cue");
  if (!(cue instanceof ObjectValue)) return undefined;
  return Object.fromEntries(
    [...(cue.value?.entries() ?? [])].map(([key, value]) => [key, String(value?.valueObject ?? "")]),
  );
}

export function writtenCueOf(table: ObjectValue): string | undefined {
  const fields = cueTableFields(table);
  return fields && writtenCue(fields);
}
