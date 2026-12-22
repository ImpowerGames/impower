import type { TextInstruction } from "../../../core/types/Instruction";

interface HeldParams {
  time?: unknown;
  instructions?: TextInstruction[];
}

interface WrittenRecord {
  sequence: TextInstruction[];
  current: TextInstruction[];
}

interface PlannedTimes {
  time: number;
  hold: number;
}

export interface PlayedTimes {
  time: number;
  line: number;
  words: number;
}

const startWritten = (instructions: TextInstruction[], played: PlayedTimes): TextInstruction[] =>
  instructions.map(({ wordsAfter, ...event }) =>
    wordsAfter == null
      ? event
      : {
          ...event,
          after: (Math.max(0, played.time - played.line + wordsAfter * 1000) + (event.after ?? 0) * 1000 - wordsAfter * 1000) / 1000,
        },
  );

export const placeWritten = (written: WrittenRecord, played: PlayedTimes): void => {
  written.sequence = startWritten(written.sequence, played);
  written.current = startWritten(written.current, played);
};

const startParams = (params: HeldParams | undefined, planned: PlannedTimes, played: PlayedTimes): void => {
  if (typeof params?.time !== "number") {
    return;
  }
  if (planned.hold === 0 || params.time !== planned.time) {
    params.time += played.words - planned.time - planned.hold;
    return;
  }
  params.time = played.line;
  if (params.instructions) {
    params.instructions = startWritten(params.instructions, played);
  }
};

export const startHeld = (messages: readonly object[], planned: PlannedTimes, played: PlayedTimes): void => {
  for (const message of messages) {
    startParams((message as { params?: HeldParams }).params, planned, played);
  }
};
