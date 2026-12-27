import type { TextInstruction } from "../../../core/types/Instruction";
import type { LineLabels } from "../state/UIStateStore";
import type { LineClock } from "../utils/lineClock";

export interface Presented {
  time?: number;
  clock?: LineClock;
  lag?: number;
  complete: boolean;
  held?: true;
}

export interface PresentedText extends Presented {
  sequence: TextInstruction[];
  shown: number;
  current: TextInstruction[];
  currentShown: number;
  line?: LineLabels;
}
