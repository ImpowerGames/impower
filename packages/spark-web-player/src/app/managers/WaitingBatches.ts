import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import {
  BatchElementsMessage,
  type BatchElementsParams,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import type { WriteImageInstruction } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import type { StreamMessage } from "../../../../spark-engine/src/game/core/classes/Connection";
import type { Manager } from "../Manager";
import { pausableLimit, type PausableClock } from "../utils/pausableLimit";

export type Answer = Awaited<ReturnType<Manager["onReceiveRequest"]>>;

export interface DirectOp {
  msg: IMessage;
  settle?: { resolve: (value: Answer | PromiseLike<Answer>) => void; reject: (reason: unknown) => void };
}

export type Waiting = BatchElementsParams & { run?: readonly Waiting[]; released?: boolean; staged?: readonly WriteImageInstruction[]; notes?: Set<string>; direct?: DirectOp; lag?: number; epoch?: number; heldByPause?: boolean; endsHold?: boolean };

export interface WaitingBatchesHost extends PausableClock {
  pending(): Waiting | undefined;
  swapLimit(): number;
  drain(): void;
}

interface SwapWait {
  batch: Waiting;
  timer?: ReturnType<typeof setTimeout>;
  expired: boolean;
}

export class WaitingBatches {
  readonly list: Waiting[] = [];

  protected _swapWait?: SwapWait;

  protected _caught?: Waiting;

  protected _catches = false;

  constructor(protected readonly _host: WaitingBatchesHost) {}

  markHeld(): void {
    for (const waiting of this.list) {
      waiting.heldByPause = true;
    }
  }

  pause(): void {
    this._caught = undefined;
    this._catches = true;
    this.markHeld();
    this.holdPassedLines();
    if (!this.releases()) {
      this.endSwapWait();
    } else if (this._swapWait?.batch.passes) {
      this._host.drain();
    }
  }

  protected lastLineAt(): number {
    return this.list.findIndex(({ beat, passes }) => beat !== undefined && !passes);
  }

  protected holdPassedLines(): void {
    const end = this.lastLineAt();
    if (end < 0 || this.list[end]!.endsHold) {
      return;
    }
    for (const waiting of this.list.slice(0, end)) {
      if (waiting.passes) {
        waiting.endsHold = false;
      }
    }
  }

  catchPending(): void {
    if (this._catches) {
      this._catches = false;
      this._caught = this._host.pending();
    }
  }

  pausableLimit(limitMs: number): () => boolean {
    return pausableLimit(limitMs, this._host);
  }

  holdsPending(): boolean {
    const pending = this._host.pending();
    return this._host.paused() && pending !== undefined && pending === this._caught && (!pending.settled || !!pending.run?.some(({ settled }) => !settled)) && !this.releases();
  }

  releases(): boolean {
    return this._host.paused() && this.list.some(({ endsHold }) => endsHold);
  }

  holdsBeat(): boolean {
    const queued = this._host.paused() && this.list.some(({ heldByPause }) => heldByPause);
    return (queued || this._host.pending() !== undefined) && this.holds();
  }

  holdsDirect(msg: IMessage): boolean {
    return (this._host.pending() !== undefined || this.list.length > 0) && this.holds() && !this.endsHold(msg);
  }

  pushBatch(params: BatchElementsParams, lag: number, epoch: number | undefined): void {
    const endsHold = params.settled === true || this.newerThanWaiting(epoch);
    this.list.push(Object.assign(params, { lag, epoch, endsHold }));
  }

  pushDirect(direct: DirectOp): void {
    this.list.push({ messages: [], direct, epoch: epochOf(direct.msg), endsHold: this.endsHold(direct.msg) });
    if (this._swapWait || this.releases()) {
      this._host.drain();
    }
  }

  pushFollower(msg: NotificationMessage, follows: number): void {
    const last = this.list.findLastIndex((waiting) => waiting.beat === follows || waiting.follows === follows);
    this.list.splice(last + 1, 0, { messages: [], direct: { msg }, follows });
  }

  awaitsRun(batch: Waiting): boolean {
    if (batch.released) {
      return false;
    }
    const end = this.lastLineAt();
    if (end < 0 && !this._host.paused() && this.awaitSwap(batch)) {
      return true;
    }
    this.endSwapWait();
    batch.run = end < 0 ? this.list.filter(({ passes }) => passes) : this.list.slice(0, end + 1);
    for (const each of batch.run) {
      each.released = true;
    }
    return false;
  }

  awaitSwap(batch: Waiting): boolean {
    if (this._swapWait?.batch === batch) {
      return !this._swapWait.expired;
    }
    this.endSwapWait();
    const wait: SwapWait = { batch, expired: false };
    const seconds = this._host.swapLimit();
    if (seconds > 0) {
      wait.timer = setTimeout(() => {
        if (this._swapWait === wait) {
          wait.expired = true;
          this._host.drain();
        }
      }, seconds * 1000);
    }
    this._swapWait = wait;
    return true;
  }

  endSwapWait(): void {
    clearTimeout(this._swapWait?.timer);
    this._swapWait = undefined;
  }

  protected holds(): boolean {
    return (
      (this._host.paused() || this.list.some(({ heldByPause }) => heldByPause)) && !this.list.some(({ endsHold }) => endsHold)
    );
  }

  protected newerThanWaiting(epoch: number | undefined): boolean {
    return (
      epoch !== undefined &&
      [this._host.pending(), ...this.list].some((batch) => batch?.epoch !== undefined && epoch > batch.epoch)
    );
  }

  protected endsHold(msg: IMessage): boolean {
    const settled =
      BatchElementsMessage.type.isNotification(msg as NotificationMessage) &&
      ((msg as NotificationMessage).params as BatchElementsParams).settled === true;
    return settled || this.newerThanWaiting(epochOf(msg));
  }
}

const epochOf = (msg: IMessage): number | undefined => (msg as StreamMessage).epoch;
