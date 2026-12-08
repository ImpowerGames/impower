export interface DisplayCue {
  name: string;
  directives?: string;
  speaker?: string;
  parenthetical?: string;
  variant?: string;
}

export const DISPLAY_CUE_FIELDS = [
  "name",
  "directives",
  "speaker",
  "parenthetical",
  "variant",
] as const satisfies readonly (keyof DisplayCue)[];

export const DISPLAY_CUE_TEXT_FIELDS = [
  "name",
  "directives",
  "parenthetical",
] as const satisfies readonly (keyof DisplayCue)[];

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
