import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { Element } from "../classes/helpers/Element";
import type { BatchElementsParams } from "../classes/messages/BatchElementsMessage";
import type { WaitingText } from "../classes/messages/StartWordsMessage";
import type { UIContext } from "../media/PictureResolver";
import type { MotionPhase, OwnedMotion } from "../types/OwnedMotion";
import type { LineClock } from "../utils/lineClock";
import type { MessageWire } from "./ComposePort";
import type { BeatWait, CompositionKind } from "./Composition";
import type { Retirement } from "./Presence";

export interface BeatMotionComposer {
  startBeat(): number;
  composingBeat(): BeatWait | undefined;
  startWithLine(beat: BeatWait, motion: OwnedMotion): boolean;
  registerBends(beat: BeatWait, phase: MotionPhase, composed: boolean): boolean;
  begin(kind: CompositionKind, number: number): boolean;
  whileRemoving(work: () => void): void;
  afterSent(work: () => void): void;
  end(options: { time: number; swap?: boolean; after?: string[] }): Promise<void>;
  waitingText(write: IMessage): WaitingText | undefined;
  askEntered(beat: BeatWait, line: number): void;
  flush(): void;
  leave(messages: readonly IMessage[]): void;
  sendBatch(params: Omit<BatchElementsParams, "beat">, beat: number): void;
}

export interface BeatMotionPort {
  readonly wire: Pick<MessageWire, "send" | "cancel">;
  context(): UIContext | undefined;
  storyLag(): number;
  settledStoryLag(): number;
  moving(): boolean;
  transitionsLayout(): boolean;
  groupsEntered(): Promise<void> | undefined;
  retiring(): Iterable<Retirement>;
  dropExits(drops: (element: Element) => boolean): void;
  emitSettled<R>(request: RequestMessage<string, unknown, R>): Promise<R | undefined>;
  retimeWords(time: number, clock: LineClock): void;
}
