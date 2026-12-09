import type { ProgramStory } from "../../src/program/ProgramStory";
import { ObjectValue } from "../../src/runtime/Value";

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

export function storyBeats(
  story: Pick<
    ProgramStory,
    | "canContinue"
    | "Continue"
    | "ChoosePathString"
    | "currentTags"
    | "currentDisplayInstructions"
    | "onError"
  >,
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
    if (!text && story.currentDisplayInstructions.length === 0) {
      continue;
    }
    beats.push({
      text,
      tags: [...(story.currentTags ?? [])],
      tables: story.currentDisplayInstructions.map(tableEntries),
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
  story: Pick<
    ProgramStory,
    | "canContinue"
    | "Continue"
    | "ChoosePathString"
    | "currentTags"
    | "currentDisplayInstructions"
    | "onError"
    | "ChooseChoiceIndex"
  > & { currentChoices: readonly { text: string; tags: string[] | null; index: number }[] },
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
