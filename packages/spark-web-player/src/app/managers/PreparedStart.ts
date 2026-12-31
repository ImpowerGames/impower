import type AnimationHold from "../../../../spark-dom/src/classes/AnimationHold";
import { tickAround } from "../../../../spark-dom/src/utils/tickWithPage";
import type { MorphPlayback } from "../morph/MorphPlayback";
import type { PictureSwaps } from "./PictureSwaps";

export const PREPARED_FRAME_MS = 1000 / 60;

export const nextFire = (now: number, precise: number): number => now + PREPARED_FRAME_MS * Math.max(1, Math.ceil((precise - now) / PREPARED_FRAME_MS));

const PREPARED_FIRE_LIMIT_MS = 100;

const TOLD_FRAME_SLACK_MS = 1;

export interface PreparedStartHost<Batch> {
  hold: AnimationHold;
  morphs(): MorphPlayback | undefined;
  swaps: Pick<PictureSwaps, "changing" | "starting">;
  root(): Element | undefined;
  now(): number;
  preciseNow(now: number): number;
  lag(now?: number): number;
  paused(): boolean;
  framed(): boolean;
  inFrame(run: () => void): void;
  posed(): void;
  marks: { fired(batch: Batch): void; dropped(batch: Batch): void };
  drain(): void;
}

interface Armed<Batch> {
  batch: Batch;
  timer?: ReturnType<typeof setTimeout>;
  frame?: number;
  at?: number;
  due: number;
  begins: number;
  schedule?: () => void;
}

export class PreparedStart<Batch> {
  protected _armed?: Armed<Batch>;

  constructor(protected readonly _host: PreparedStartHost<Batch>) {}

  get pending(): boolean {
    return this._armed !== undefined;
  }

  fire(): void {
    const armed = this.disarm();
    if (!armed) {
      return;
    }
    const host = this._host;
    host.marks.fired(armed.batch);
    const told = armed.at !== undefined;
    const at = this.startOf(armed);
    tickAround(host.swaps.starting());
    host.hold.open(at === undefined ? undefined : at + (told ? PREPARED_FRAME_MS : 0) + host.lag(), told);
    host.morphs()?.open(host.framed(), at === undefined ? undefined : this.latenessOf(at));
  }

  drop(): void {
    const armed = this.disarm();
    if (armed) {
      this._host.marks.dropped(armed.batch);
    }
  }

  tell(told: number | undefined): void {
    if (told === undefined) {
      return;
    }
    const at = told - this._host.lag();
    const start = this._host.morphs()?.told;
    if (this._armed) {
      this._armed.at = at;
    } else if (!this._host.framed() && !start?.known) {
      start?.setMissed(this.latenessOf(at));
    }
  }

  firesAt(): number | undefined {
    const armed = this._armed;
    if (!armed) {
      return undefined;
    }
    const at = (armed.at ?? armed.begins) + this._host.lag();
    return armed.at !== undefined || at > this._host.preciseNow(this._host.now()) ? at : undefined;
  }

  resume(): void {
    this._armed?.schedule?.();
  }

  arm(batch: Batch, now: boolean): void {
    const painted = this._host.now();
    const precise = this._host.preciseNow(painted);
    const lag = this._host.lag(precise);
    const armed: Armed<Batch> = { batch, due: precise - lag, begins: nextFire(painted, precise) - lag };
    this._armed = armed;
    const root = this._host.root();
    const view = root?.ownerDocument.defaultView;
    this._host.hold.pose(root);
    this._host.posed();
    if (!now || !this._host.framed() || this._host.paused()) {
      this._host.morphs()?.pose();
    }
    if (now || !view?.requestAnimationFrame) {
      this.fire();
      return;
    }
    tickAround(this._host.swaps.changing());
    const fireThenDrain = () => {
      if (this._armed === armed && !this._host.paused()) {
        this.fire();
        setTimeout(() => this._host.drain(), 0);
      }
    };
    const frame = (time: number) => {
      armed.frame = undefined;
      if (this._armed !== armed || this._host.paused()) {
        return;
      }
      if (time < this._host.lag(time) + (armed.at === undefined ? armed.due : armed.at - TOLD_FRAME_SLACK_MS)) {
        armed.frame = view.requestAnimationFrame(frame);
        return;
      }
      this._host.inFrame(fireThenDrain);
    };
    armed.schedule = () => {
      this.stopWaiting(armed);
      armed.timer = setTimeout(fireThenDrain, PREPARED_FIRE_LIMIT_MS);
      armed.frame = view.requestAnimationFrame(frame);
    };
    if (!this._host.paused()) {
      armed.schedule();
    }
  }

  protected startOf({ at }: Armed<Batch>): number | undefined {
    const painted = this._host.now();
    const now = painted - this._host.lag();
    if (at !== undefined) {
      return (Math.abs(now - at) <= TOLD_FRAME_SLACK_MS ? now : at) - PREPARED_FRAME_MS;
    }
    if (this._host.framed()) {
      return undefined;
    }
    const missed = Math.floor((this._host.preciseNow(painted) - painted) / PREPARED_FRAME_MS);
    const start = painted + missed * PREPARED_FRAME_MS;
    return start - this._host.lag(start);
  }

  protected disarm(): Armed<Batch> | undefined {
    const armed = this._armed;
    this._armed = undefined;
    if (armed) {
      this.stopWaiting(armed);
    }
    return armed;
  }

  protected stopWaiting(armed: Armed<Batch>): void {
    clearTimeout(armed.timer);
    if (armed.frame !== undefined) {
      this._host.root()?.ownerDocument.defaultView?.cancelAnimationFrame?.(armed.frame);
      armed.frame = undefined;
    }
  }

  protected latenessOf(at: number): () => number {
    return () => (this._host.now() - this._host.lag() - at) / 1000;
  }
}
