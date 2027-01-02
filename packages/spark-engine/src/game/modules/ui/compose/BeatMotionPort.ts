import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { Element } from "../classes/helpers/Element";
import type { BatchElementsParams } from "../classes/messages/BatchElementsMessage";
import type { WaitingText } from "../classes/messages/StartWordsMessage";
import type { UIContext } from "../media/PictureResolver";
import type { OwnedMotion } from "../types/OwnedMotion";
import type { LineClock } from "../utils/lineClock";
import type { MessageWire } from "./ComposePort";
import type { BeatWait } from "./Composition";
import type { PassingLines } from "./PassingLines";
import type { Retirement } from "./Presence";
import type { WaitHolds } from "./WaitHolds";

export interface BeatMotionComposer {
  readonly turning: boolean;
  startBeat(): number;
  composingBeat(): BeatWait | undefined;
  startWithLine(beat: BeatWait, motion: OwnedMotion): boolean;
  beginTurn(beat: BeatWait): boolean;
  whileRemoving(work: () => void): void;
  afterSent(work: () => void): void;
  end(options: { time: number; swap?: boolean; after?: string[] }): Promise<void>;
  waitingText(write: IMessage): WaitingText | undefined;
  entersWithWords(beat: BeatWait): boolean;
  enterWithWords(beat: BeatWait, start: () => void, line: number, time: number): void;
  askEntered(beat: BeatWait, line: number): void;
  flush(): void;
  leave(messages: readonly IMessage[]): void;
  readonly holds: Pick<WaitHolds, "release">;
  readonly lines: Pick<PassingLines, "passing">;
  sendBatch(params: Omit<BatchElementsParams, "beat">, beat: number): void;
}

export interface BeatMotionPort {
  readonly wire: Pick<MessageWire, "send" | "cancel">;
  context(): UIContext | undefined;
  storyLag(): number;
  settledStoryLag(): number;
  moving(): boolean;
  transitionsLayout(): boolean;
  retiring(): Iterable<Retirement>;
  endAnimations(elements: readonly Element[]): void;
  retimePictures(from: number, to: number): void;
  dropExits(drops: (element: Element) => boolean): void;
  emitSettled<R>(request: RequestMessage<string, unknown, R>): Promise<R | undefined>;
  retimeWords(time: number, clock: LineClock): void;
}
