import { ObjectValue } from "../../src/runtime/Value";
import type { Value } from "../../src/vm";

export interface Beat {
  text: string;
  tags: string[];
  tables: unknown[];
}

const tableEntries = (table: ObjectValue): unknown[] =>
  [...(table.value?.entries() ?? [])].map(([key, value]) => [
    key,
    value instanceof ObjectValue ? tableEntries(value) : value?.valueObject,
  ]);

const RUN_KINDS: ReadonlySet<unknown> = new Set(["text", "raw", "value", "tag", "directive"]);

const isRunList = (value: Value): boolean =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((item) => item !== null && typeof item === "object" && !Array.isArray(item) && RUN_KINDS.has(item["kind"]));

const plainEntry = (value: Value): unknown =>
  isRunList(value) ? value : value !== null && typeof value === "object" ? plainEntries(value) : value;

const plainEntries = (table: Value): unknown[] => {
  if (Array.isArray(table)) {
    return table.map((value, index) => [String(index + 1), plainEntry(value)]);
  }
  return table !== null && typeof table === "object"
    ? Object.entries(table).map(([key, value]) => [key, plainEntry(value)])
    : [];
};

export type PlayedStory = {
  readonly canContinue: boolean;
  Continue(): string | null;
  ChoosePathString(path: string): void;
  onError: ((message: string, type: number) => void) | null;
  readonly currentTags: readonly string[] | null;
} &
  (
    | { readonly currentDisplay: readonly Value[] }
    | { readonly currentDisplayInstructions: readonly ObjectValue[] }
  );

const shownTables = (story: PlayedStory): unknown[] =>
  "currentDisplay" in story
    ? story.currentDisplay.map(plainEntries)
    : story.currentDisplayInstructions.map(tableEntries);

export function storyBeats(
  story: PlayedStory,
  from?: string,
  maxContinues = Infinity,
): { beats: Beat[]; errors: string[]; continues: number } {
  const errors: string[] = [];
  story.onError = (message, type) => {
    errors.push(`${type}: ${message}`);
  };
  if (from) {
    story.ChoosePathString(from);
  }
  const beats: Beat[] = [];
  let continues = 0;
  while (story.canContinue && continues < maxContinues) {
    const text = story.Continue() ?? "";
    continues += 1;
    const tables = shownTables(story);
    if (!text && tables.length === 0) {
      continue;
    }
    beats.push({
      text,
      tags: [...(story.currentTags ?? [])],
      tables,
    });
  }
  return { beats, errors, continues };
}

export interface MenuChoice {
  text: string;
  tags: string[];
  index: number;
}

export interface Menu {
  afterBeat: number;
  choices: MenuChoice[];
  picked: number;
}

export function storyRun(
  story: PlayedStory & {
      ChooseChoiceIndex(index: number): void;
      currentChoices: readonly { text: string; tags: readonly string[] | null; index: number }[];
    },
  picks: readonly number[] = [],
  {
    from,
    maxChoices = 12,
    maxContinues = Infinity,
  }: { from?: string; maxChoices?: number; maxContinues?: number } = {},
): { beats: Beat[]; errors: string[]; continues: number; menus: Menu[] } {
  const beats: Beat[] = [];
  const errors: string[] = [];
  const menus: Menu[] = [];
  let continues = 0;
  let first = true;
  for (;;) {
    const run = storyBeats(story, first ? from : undefined, maxContinues - continues);
    first = false;
    beats.push(...run.beats);
    errors.push(...run.errors);
    continues += run.continues;
    const choices = story.currentChoices.map((choice) => ({
      text: choice.text,
      tags: [...(choice.tags ?? [])],
      index: choice.index,
    }));
    if (choices.length === 0 || continues >= maxContinues) {
      break;
    }
    if (menus.length >= maxChoices) {
      menus.push({ afterBeat: beats.length, choices, picked: -1 });
      break;
    }
    const picked = (picks[menus.length] ?? 0) % choices.length;
    menus.push({ afterBeat: beats.length, choices, picked });
    story.ChooseChoiceIndex(picked);
  }
  return { beats, errors, continues, menus };
}
