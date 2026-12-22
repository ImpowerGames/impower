import type { TextInstruction } from "../../../core/types/Instruction";

interface HeldParams {
  time?: unknown;
  instructions?: TextInstruction[];
}

interface LineTimes {
  time: number;
  hold: number;
}

interface PlayedTimes {
  line: number;
  words: number;
}

export const startHeld = (params: HeldParams | undefined, planned: LineTimes, played: PlayedTimes, isName: boolean): void => {
  if (typeof params?.time !== "number") {
    return;
  }
  if (planned.hold === 0 || params.time !== planned.time) {
    params.time += played.words - planned.time - planned.hold;
    return;
  }
  params.time = played.line;
  if (!isName) {
    const early = (played.words - planned.hold - played.line) / 1000;
    params.instructions = params.instructions?.map((event) =>
      (event.after ?? 0) * 1000 >= planned.hold ? { ...event, after: (event.after ?? 0) + early } : event,
    );
  }
};
