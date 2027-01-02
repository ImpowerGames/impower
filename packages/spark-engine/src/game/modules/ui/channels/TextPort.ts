import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { TextEffect } from "@impower/sparkdown/src/compiler/types";
import type { TextInstruction } from "../../../core/types/Instruction";
import type { Element } from "../classes/helpers/Element";
import type { LineLabels, LineText } from "../state/UIStateStore";
import type { ElementState } from "../types/ElementState";
import type { TextState } from "../types/TextState";

export interface TextPort {
  simulating(): boolean;
  storyLag(): number;
  textFor(target: string, element: Element): TextState[] | undefined;
  emptyClear(target: string, element: Element): boolean;
  noteCleared(target: string): void;
  lineHeld(target: string, line: LineLabels, unmarked: boolean): boolean;
  keepLineText(target: string, keep: (line: LineText) => boolean): void;
  replaceLineText(target: string): void;
  holdsRoom(element: Element): boolean;
  releaseRoom(element: Element): boolean;
  holdRooms(settled: Element): void;
  noteHidden(element: Element, hidden: boolean): void;
  updateElementUncounted(element: Element, state: ElementState): void;
  textEffectsFor(instructions: readonly TextInstruction[]): Record<string, TextEffect> | undefined;
  namesWriteElements(target: string, elements: Element[]): boolean;
  warnUndeclaredWriteTarget(target: string): void;
  emitSettled<R>(request: RequestMessage<string, unknown, R>): Promise<R | undefined>;
}
