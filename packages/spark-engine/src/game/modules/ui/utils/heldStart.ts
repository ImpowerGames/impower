import type { TextInstruction } from "../../../core/types/Instruction";

interface HeldParams {
  time?: unknown;
  instructions?: TextInstruction[];
}

interface WrittenRecord {
  sequence: TextInstruction[];
  current: TextInstruction[];
}

interface LineTimes {
  time: number;
  hold: number;
}

interface PlayedTimes {
  line: number;
  words: number;
}

const startWritten = (instructions: TextInstruction[], hold: number, played: PlayedTimes): TextInstruction[] => {
  const shift = (played.words - hold - played.line) / 1000;
  return instructions.map((event) =>
    (event.after ?? 0) * 1000 >= hold ? { ...event, after: (event.after ?? 0) + shift } : event,
  );
};

export const placeWritten = (written: WrittenRecord, hold: number, played: PlayedTimes, isName: boolean): void => {
  if (!isName) {
    written.sequence = startWritten(written.sequence, hold, played);
    written.current = startWritten(written.current, hold, played);
  }
};

export const startHeld = (params: HeldParams | undefined, planned: LineTimes, played: PlayedTimes, isName: boolean): void => {
  if (typeof params?.time !== "number") {
    return;
  }
  if (planned.hold === 0 || params.time !== planned.time) {
    params.time += played.words - planned.time - planned.hold;
    return;
  }
  params.time = played.line;
  if (!isName && params.instructions) {
    params.instructions = startWritten(params.instructions, planned.hold, played);
  }
};
