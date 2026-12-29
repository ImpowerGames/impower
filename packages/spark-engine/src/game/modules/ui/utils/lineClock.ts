import type { TextInstruction } from "../../../core/types/Instruction";
import type { WordStarts, WordsWait } from "../classes/messages/StartWordsMessage";

type Starts = Partial<Record<WordsWait, number>>;

export interface LineClock extends WordStarts {
  words: number;
  entry?: Starts;
}

export const entryClock = (clock: LineClock): LineClock => {
  const { line, words, own, entry } = clock;
  return entry ? { ...entry, line, words, own } : clock;
};

export const clockOf = (clock: LineClock, elements: readonly string[]): LineClock => {
  const starts = elements.flatMap((id) => clock.own?.[id] ?? []);
  const start = Math.max(...starts);
  return starts.length > 0 ? { ...clock, resize: start, motion: start } : clock;
};

export const laterBy = ({ line, resize, motion, own = {} }: WordStarts, ms: number): WordStarts => ({
  line: line + ms,
  ...(resize !== undefined ? { resize: resize + ms } : {}),
  ...(motion !== undefined ? { motion: motion + ms } : {}),
  own: Object.fromEntries(Object.entries(own).map(([id, start]) => [id, start + ms])),
});

export const startsLate = (clock: LineClock): boolean =>
  [clock, clock.entry].some((starts) => Math.max(starts?.resize ?? 0, starts?.motion ?? 0) > clock.line);

export const latestStarts = (answers: readonly (WordStarts | undefined)[], late: number): Starts => {
  const known = answers.length > 0 ? answers : [undefined];
  const latest = (wait: WordsWait) => {
    const starts = known.flatMap((answer) => (answer ? (answer[wait] ?? []) : late));
    return starts.length > 0 ? { [wait]: Math.max(...starts) } : {};
  };
  return { ...latest("resize"), ...latest("motion") };
};

interface PlannedTimes {
  time: number;
  hold: number;
}

interface HeldParams {
  time?: unknown;
}

export interface PlacedText {
  time: number;
  instructions: TextInstruction[];
  together: boolean;
}

const holdOf = (event: TextInstruction | undefined): number => (event?.wordsAfter ?? 0) * 1000;

const startsWithWords = (event: TextInstruction): boolean => Boolean(event.reached || event.afterWait);

const opening = (events: readonly TextInstruction[]): TextInstruction[] =>
  events.filter((event) => !startsWithWords(event));

export const writesOnReached = (events: readonly TextInstruction[]): boolean => events.some(startsWithWords);

export const opensLater = (events: readonly TextInstruction[]): boolean => events.length > 0 && events.every((event) => event.afterWait);

const UNREACHED_S = 3600;

export const openingOnly = (events: readonly TextInstruction[]): TextInstruction[] | undefined =>
  opening(events).some((event) => event.control !== "erase")
    ? events.map((event) => (startsWithWords(event) ? { ...event, after: (event.after ?? 0) + UNREACHED_S } : event))
    : undefined;

export const openingHold = (events: readonly TextInstruction[]): number => holdOf(events.find((event) => !event.reached));

export const wordsWait = (
  events: readonly TextInstruction[],
  effectEnds: (event: TextInstruction) => boolean,
): WordsWait | undefined => {
  const opens = events.filter((event) => !event.reached && event.control !== "erase");
  if (opens.length === 0) {
    return undefined;
  }
  const chosen = opens[0]!.start_after;
  if (chosen === "resize" || chosen === "motion") {
    return chosen;
  }
  const types = opens.some((event) => (event.after ?? 0) !== (opens[0]!.after ?? 0) || effectEnds(event));
  return types && chosen !== "nothing" ? "resize" : undefined;
};

export const typesOverTime = (events: readonly TextInstruction[]): boolean =>
  opening(events).some((event) => event.control !== "erase" && (event.after ?? 0) > 0);

const lagOf = (event: TextInstruction, clock: LineClock, waits: WordsWait | undefined): number => {
  const start = startsWithWords(event) ? clock.words : waits ? (clock[waits] ?? clock.line) : clock.line;
  return Math.max(0, start - clock.line - holdOf(event));
};

export const placeText = (
  events: TextInstruction[],
  clock: LineClock,
  waits: WordsWait | undefined,
  line = clock.line,
  shown = 0,
): PlacedText => {
  const lag = events[shown] ? lagOf(events[shown], clock, waits) : 0;
  let together = true;
  const instructions = events.map((event, i) => {
    const later = i < shown ? 0 : lagOf(event, clock, waits) - lag;
    if (later === 0) {
      return event;
    }
    together = false;
    return { ...event, after: (event.after ?? 0) + later / 1000 };
  });
  return { time: line + lag, instructions, together };
};

export const placeAfterWords = (params: HeldParams | undefined, planned: PlannedTimes, clock: LineClock): void => {
  if (typeof params?.time === "number") {
    params.time += clock.words - planned.time - planned.hold;
  }
};
