import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import { BatchElementsMessage, type BatchElementsParams } from "../classes/messages/BatchElementsMessage";
import type { BeatWait } from "./Composition";
import { carriedBends } from "./SettledPictures";

const LINE_LIMIT = 100;

interface PassingBatch {
  params: BatchElementsParams;
  beats: BeatWait[];
  time: number;
  claimed: boolean;
}

export interface PassingPort {
  groupsWait(): boolean;
  settledBy(beats: readonly BeatWait[]): IMessage[] | undefined;
}

const batchParams = (message: IMessage): BatchElementsParams | undefined => {
  const notification = message as ReturnType<typeof BatchElementsMessage.type.notification>;
  return BatchElementsMessage.type.isNotification(notification) ? notification.params : undefined;
};

const joins = ({ sweep, swap, settled, after, waitsForSwap }: BatchElementsParams): boolean =>
  !sweep && !swap && !settled && !after && !waitsForSwap;

const noEarlier = (messages: readonly IMessage[], time: number): IMessage[] =>
  messages.map((message) => {
    const { params } = message as { params?: { time?: number } };
    return params?.time !== undefined && params.time < time ? ({ ...message, params: { ...params, time } } as IMessage) : message;
  });

const elementsOf = (messages: readonly IMessage[]): Set<string> =>
  new Set(messages.flatMap((message) => (message as { params?: { elements?: string[] } }).params?.elements ?? []));

const without = (pictures: readonly IMessage[], elements: ReadonlySet<string>): IMessage[] =>
  pictures.filter((picture) => ![...elementsOf([picture])].some((id) => elements.has(id)));

const idOf = (message: IMessage): string | number | undefined => (message as { id?: string | number }).id;

const joined = (first: BatchElementsParams, next: BatchElementsParams): BatchElementsParams => {
  const messages = [...first.messages, ...next.messages];
  const sent = new Set(messages.map(idOf));
  const waitsForPictures = [...(first.waitsForPictures ?? []), ...(next.waitsForPictures ?? [])].filter((picture) => !sent.has(idOf(picture)));
  const opening = next.openingPictures ?? [];
  const openingPictures = [
    ...without(first.openingPictures ?? [], new Set([...elementsOf(opening), ...carriedBends(next.messages)])),
    ...opening,
  ];
  const settled = next.settledPictures ?? [];
  const settledPictures = [...without(first.settledPictures ?? [], elementsOf(settled)), ...settled];
  const { waitsForPictures: _waits, openingPictures: _opening, settledPictures: _settled, ...rest } = { ...first, ...next };
  return {
    ...rest,
    messages,
    ...(waitsForPictures.length > 0 ? { waitsForPictures } : {}),
    ...(openingPictures.length > 0 ? { openingPictures } : {}),
    ...(settledPictures.length > 0 ? { settledPictures } : {}),
  };
};

const startsAtOnce = ({ asks, turns, entersInTurn, entersAfterLeave, motions }: BeatWait): boolean =>
  asks.length === 0 && !turns && !entersInTurn && !entersAfterLeave && motions.every(({ started }) => started !== undefined);

export class PassingLines {
  protected _passing?: PassingBatch;

  protected _sentAs = new Map<number, number>();

  constructor(
    protected readonly _send: (message: IMessage) => void,
    protected readonly _port: PassingPort,
  ) {}

  get passing(): boolean {
    return this._passing !== undefined;
  }

  claim(): void {
    if (this._passing) {
      this._passing.claimed = true;
    }
  }

  sendLine(params: BatchElementsParams, beat: BeatWait | undefined, asks: boolean): void {
    if (this._port.groupsWait()) {
      this.release();
    }
    const before = this._passing;
    const beats = [...(before?.beats ?? []), ...(beat ? [beat] : [])];
    if (beat?.passes && !asks && this.passes(params, beat)) {
      this._passing = { params: before ? this.join(before, params, beats) : params, beats, time: beat.time, claimed: false };
      return;
    }
    if (before && params.time !== undefined && joins(params)) {
      before.params = this.join(before, params, beats);
    } else {
      this.send(BatchElementsMessage.type.notification(params));
    }
    this.release();
  }

  send(message: IMessage): void {
    const before = this._passing;
    const params = batchParams(message);
    if (before && params && joins(params)) {
      const { beat: _beat, follows: _follows, time: _time, ...rest } = params;
      before.params = joined(before.params, rest);
      return;
    }
    this.release();
    this._send(params ? this.numbered(message, params) : message);
  }

  release(): boolean {
    const passing = this._passing;
    this._passing = undefined;
    if (passing) {
      const { params, beats } = passing;
      this._sentAs = new Map(beats.map(({ number }) => [number, params.beat ?? number]));
      this._send(BatchElementsMessage.type.notification(params));
    }
    return passing !== undefined;
  }

  releaseUnclaimed(): boolean {
    return !this._passing?.claimed && this.release();
  }

  drop(): void {
    this._passing = undefined;
    this._sentAs.clear();
  }

  protected passes(params: BatchElementsParams, beat: BeatWait): boolean {
    return joins(params) && startsAtOnce(beat) && !this._port.groupsWait() && (this._passing?.beats.length ?? 0) < LINE_LIMIT;
  }

  protected join({ params, time }: PassingBatch, next: BatchElementsParams, beats: readonly BeatWait[]): BatchElementsParams {
    const starts = next.time ?? time;
    const { settledBy: _settledBy, ...line } = joined(
      {
        ...params,
        messages: noEarlier(params.messages, starts),
        ...(params.waitsForPictures ? { waitsForPictures: noEarlier(params.waitsForPictures, starts) } : {}),
      },
      next,
    );
    const settles = line.settledPictures && this._port.settledBy(beats);
    return { ...line, ...(settles ? { settledBy: settles } : {}) };
  }

  protected numbered(message: IMessage, params: BatchElementsParams): IMessage {
    const beat = params.beat !== undefined ? this._sentAs.get(params.beat) : undefined;
    const follows = params.follows !== undefined ? this._sentAs.get(params.follows) : undefined;
    return beat === undefined && follows === undefined
      ? message
      : ({ ...message, params: { ...params, ...(beat !== undefined ? { beat } : {}), ...(follows !== undefined ? { follows } : {}) } } as IMessage);
  }
}
