import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { BatchElementsMessage, type BatchElementsParams } from "../classes/messages/BatchElementsMessage";
import { CreateElementMessage } from "../classes/messages/CreateElementMessage";
import { DestroyElementMessage } from "../classes/messages/DestroyElementMessage";
import { StartWordsMessage } from "../classes/messages/StartWordsMessage";
import { WriteTextMessage } from "../classes/messages/WriteTextMessage";
import type { BeatWait } from "./Composition";
import { carriedBends } from "./SettledPictures";

const LINE_LIMIT = 100;

interface PassingBatch {
  params: BatchElementsParams;
  beats: BeatWait[];
  time: number;
  claimed: boolean;
  waits: boolean;
}

export interface PassingPort {
  composing(): boolean;
  groupsWait(): boolean;
  pinned(element: string): boolean;
  cancel(id: string | number): void;
  settledBy(beats: readonly BeatWait[]): IMessage[] | undefined;
}

const batchParams = (message: IMessage): BatchElementsParams | undefined => {
  const notification = message as ReturnType<typeof BatchElementsMessage.type.notification>;
  return BatchElementsMessage.type.isNotification(notification) ? notification.params : undefined;
};

const joins = ({ sweep, swap, settled, after, waitsForSwap }: BatchElementsParams): boolean =>
  !sweep && !swap && !settled && !after && !waitsForSwap;

const opsOf = ({ messages }: BatchElementsParams): RequestMessage[] =>
  messages.flatMap((message) => batchParams(message)?.messages ?? [message]) as RequestMessage[];

const startsLate = (params: BatchElementsParams): boolean => {
  const ops = opsOf(params);
  if (ops.some((op) => StartWordsMessage.type.isRequest(op) || (op.params as { startsWithLine?: boolean } | undefined)?.startsWithLine)) {
    return false;
  }
  const written = ops.flatMap((op) =>
    WriteTextMessage.type.isRequest(op) && !op.params.held ? op.params.instructions.filter(({ text }) => text == null || /\S/.test(text)) : [],
  );
  return written.length > 0 && written.every(({ after }) => (after ?? 0) > 0);
};

const liftsMade = (first: BatchElementsParams, next: BatchElementsParams): boolean => {
  const made = new Set(opsOf(first).flatMap((op) => (CreateElementMessage.type.isRequest(op) ? [op.params.element] : [])));
  return opsOf(next).some((op) =>
    (op.params as { effects?: { element: string; lifts?: boolean }[] } | undefined)?.effects?.some(({ element, lifts }) => lifts && made.has(element)),
  );
};

const removesOthers = (kept: BatchElementsParams, removal: BatchElementsParams): boolean => {
  const named = JSON.stringify(kept);
  return opsOf(removal).every((op) => DestroyElementMessage.type.isRequest(op) && !named.includes(op.params.element));
};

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

  protected _passedInStep = 0;

  protected _wentAlone = false;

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
    if (this._port.groupsWait() || (this._passing && (startsLate(params) || liftsMade(this._passing.params, params)))) {
      this.release();
    }
    const before = this._passing;
    const beats = [...(before?.beats ?? []), ...(beat ? [beat] : [])];
    if (beat?.passes && !asks && this.passes(params, beat)) {
      this._passedInStep += 1;
      this._passing = { params: before ? this.join(before, params, beats) : params, beats, time: beat.time, claimed: false, waits: false };
      this._wentAlone = false;
      return;
    }
    this._passedInStep = 0;
    if (before && params.time !== undefined && joins(params)) {
      before.params = this.join(before, params, beats);
    } else {
      this.send(BatchElementsMessage.type.notification(params));
    }
    this.release();
    this._wentAlone = false;
  }

  send(message: IMessage): void {
    if (this._passing?.waits && !this._port.composing()) {
      this.release();
    }
    this.sendInOrder(message);
  }

  sendRemovals(message: IMessage): void {
    const params = batchParams(message);
    if (params && this._passing?.waits && joins(params) && removesOthers(this._passing.params, params)) {
      this._send(this.numbered(message, params));
      return;
    }
    this.sendInOrder(message);
  }

  protected sendInOrder(message: IMessage): void {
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

  release(): void {
    const passing = this._passing;
    this._passing = undefined;
    if (passing) {
      const { params, beats } = passing;
      const kept = [...this._sentAs].slice(-LINE_LIMIT);
      this._sentAs = new Map([...kept, ...beats.map(({ number }) => [number, params.beat ?? number] as const)]);
      this._wentAlone = true;
      this._send(BatchElementsMessage.type.notification(params));
    }
  }

  releaseAlone(): boolean {
    this.release();
    const alone = this._wentAlone;
    this._wentAlone = false;
    return alone;
  }

  releaseUnclaimed(): boolean {
    if (this._passing?.claimed) {
      this._passing.waits = true;
      return false;
    }
    this._passedInStep = 0;
    return this.releaseAlone();
  }

  drop(): void {
    const passing = this._passing;
    this._passing = undefined;
    this._wentAlone = false;
    this._sentAs.clear();
    for (const message of passing?.params.messages ?? []) {
      const id = idOf(message);
      if (id !== undefined) {
        this._port.cancel(id);
      }
    }
  }

  protected passes(params: BatchElementsParams, beat: BeatWait): boolean {
    return joins(params) && startsAtOnce(beat) && !this._port.groupsWait() && this._passedInStep < LINE_LIMIT;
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
    const unpinned = (pictures: readonly IMessage[] = []) => pictures.filter((picture) => ![...elementsOf([picture])].some((id) => this._port.pinned(id)));
    const { openingPictures: opening, settledPictures: settled, ...rest } = line;
    const openingPictures = unpinned(opening);
    const settledPictures = unpinned(settled);
    const settles = settledPictures.length > 0 && this._port.settledBy(beats);
    return {
      ...rest,
      ...(openingPictures.length > 0 ? { openingPictures } : {}),
      ...(settledPictures.length > 0 ? { settledPictures } : {}),
      ...(settles ? { settledBy: settles } : {}),
    };
  }

  protected numbered(message: IMessage, params: BatchElementsParams): IMessage {
    const beat = params.beat !== undefined ? this._sentAs.get(params.beat) : undefined;
    const follows = params.follows !== undefined ? this._sentAs.get(params.follows) : undefined;
    return beat === undefined && follows === undefined
      ? message
      : ({ ...message, params: { ...params, ...(beat !== undefined ? { beat } : {}), ...(follows !== undefined ? { follows } : {}) } } as IMessage);
  }
}
