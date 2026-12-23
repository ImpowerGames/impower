import type { TextInstruction } from "../../../core/types/Instruction";
import type { LineLabels } from "../state/UIStateStore";

export interface Presented {
  time?: number;
  cueTime?: number;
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
