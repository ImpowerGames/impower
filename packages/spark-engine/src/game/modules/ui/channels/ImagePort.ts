import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { ImageInstruction } from "../../../core/types/Instruction";
import type { Element } from "../classes/helpers/Element";
import type { UIContext } from "../media/PictureResolver";
import type { ElementState } from "../types/ElementState";

export interface ImagePort {
  context(): UIContext | undefined;
  timedPicture(event: ImageInstruction): boolean;
  showsMovieStill(): boolean;
  placedElements(target: string, within?: (element: Element) => boolean): Element[];
  picturePlace(target: string): string | null | undefined;
  noteCleared(target: string): void;
  noteWrote(target: string, sequence: readonly ImageInstruction[]): void;
  pictureEmptied(element: Element, emptied?: readonly string[]): boolean;
  withoutEmptiedLive(target: string): Element[] | undefined;
  holdsRoom(element: Element): boolean;
  keptHidden(element: Element): boolean;
  showsPicture(target: string): boolean;
  noteHidden(element: Element, hidden: boolean): void;
  noteTaken(elements: readonly Element[]): void;
  updateElementUncounted(element: Element, state: ElementState): void;
  namesWriteElements(target: string, elements: Element[]): boolean;
  emitSettled<R>(request: RequestMessage<string, unknown, R>): Promise<R | undefined>;
  settled<R>(method: string, answer: Promise<R>): Promise<R | undefined>;
}
