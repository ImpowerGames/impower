import { plainText, type StoryPart } from "../../src/display/storyParts";
import type { VmOptions } from "../../src/vm";
import { MAIN_FILE, type Files, type RecordOf, type StopRecord } from "../corpus/caseFormat";
import type { CorpusStory } from "../corpus/CorpusStory";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";

export const lines = (...rows: string[]): string => `${rows.join("\n")}\n`;

export const mainFile = (text: string): Files => new Map([[MAIN_FILE, text]]);

export const memoryStory = (
  source: string | Files,
  context: RecordingContext,
  options?: VmOptions,
  localOffset?: number,
): CorpusStory => {
  const { story } = recordedStory(typeof source === "string" ? mainFile(source) : source, "story", context);
  story.perform({
    op: "createVm",
    ...(options ? { options } : {}),
    ...(localOffset === undefined ? {} : { localOffset }),
  });
  return story;
};

export const shownText = (stop: StopRecord): string | null => {
  switch (stop.kind) {
    case "beat":
      return plainText(stop.beat.parts as unknown as StoryPart[]).trim();
    case "choices":
      return stop.caption ? plainText(stop.caption.parts as unknown as StoryPart[]).trim() : null;
    case "ended":
      return stop.last ? plainText(stop.last.parts as unknown as StoryPart[]).trim() : null;
    default:
      return null;
  }
};

export const run = (story: CorpusStory): RecordOf<"run"> => story.perform({ op: "run" });

export const runText = (story: CorpusStory): string | null => shownText(run(story).stop);

export interface Played {
  readonly beats: string[];
  readonly stop: StopRecord;
}

export const playOn = (story: CorpusStory, limit = 64): Played => {
  const beats: string[] = [];
  for (let runs = 0; runs < limit; runs += 1) {
    const record = run(story);
    const text = shownText(record.stop);
    if (text) {
      beats.push(text);
    }
    if (record.stop.kind !== "beat") {
      return { beats, stop: record.stop };
    }
  }
  throw new Error(`The story ran ${limit} times without stopping at anything but a beat.`);
};

export const choicesOf = (stop: StopRecord): string[] =>
  stop.kind === "choices" ? stop.choices.map((choice) => plainText(choice.parts as unknown as StoryPart[])) : [];
