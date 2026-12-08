export interface DisplayCue {
  name: string;
  name_played?: string;
  directives?: string;
  speaker?: string;
  parenthetical?: string;
  parenthetical_played?: string;
  variant?: string;
}

export const DISPLAY_CUE_FIELDS = [
  "name",
  "name_played",
  "directives",
  "speaker",
  "parenthetical",
  "parenthetical_played",
  "variant",
] as const satisfies readonly (keyof DisplayCue)[];

export const DISPLAY_CUE_TEXT_FIELDS = [
  "name",
  "directives",
  "parenthetical",
] as const satisfies readonly (keyof DisplayCue)[];

export const DISPLAY_CUE_PLAYED_COPIES = [
  "name_played",
  "parenthetical_played",
] as const satisfies readonly (keyof DisplayCue)[];

export const DISPLAY_CUE_PLAYED_FIELDS = [
  ...DISPLAY_CUE_PLAYED_COPIES,
  "directives",
] as const satisfies readonly (keyof DisplayCue)[];

export function shownCue<T extends Partial<Record<(typeof DISPLAY_CUE_PLAYED_FIELDS)[number], string>>>(
  cue: T,
): T {
  const shown = { ...cue };
  for (const field of DISPLAY_CUE_PLAYED_FIELDS) delete shown[field];
  return shown;
}

export function readDisplayCue(
  table: unknown,
): DisplayCue | undefined {
  if (table === null || typeof table !== "object" || Array.isArray(table)) {
    return undefined;
  }
  const fields = table as Record<string, unknown>;
  const text = (key: keyof DisplayCue) =>
    typeof fields[key] === "string" && fields[key] ? (fields[key] as string) : undefined;
  const cue: DisplayCue = { name: text("name") ?? "" };
  for (const key of DISPLAY_CUE_FIELDS) {
    const value = key === "name" ? undefined : text(key);
    if (value) cue[key] = value;
  }
  return cue.name || cue.directives || cue.speaker || cue.parenthetical || cue.variant
    ? cue
    : undefined;
}
