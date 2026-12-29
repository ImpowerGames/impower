import type AnimationHold from "../../../../spark-dom/src/classes/AnimationHold";
import type { MorphPlayback } from "../morph/MorphPlayback";

export const PREPARED_FRAME_MS = 1000 / 60;

const PREPARED_FIRE_LIMIT_MS = 100;

const TOLD_FRAME_SLACK_MS = 1;

export interface PreparedStartHost<Batch> {
  hold: AnimationHold;
  morphs(): MorphPlayback | undefined;
  view(): Window | null | undefined;
  now(): number;
  preciseNow(now: number): number;
  lag(now?: number): number;
  framed(): boolean;
  inFrame(run: () => void): void;
  fired(batch: Batch): void;
  dropped(batch: Batch): void;
  drain(): void;
}

interface Armed<Batch> {
  batch: Batch;
  timer?: ReturnType<typeof setTimeout>;
  at?: number;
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
    host.fired(armed.batch);
    const at = this.startOf(armed);
    host.hold.open(at === undefined ? undefined : at + host.lag(), armed.at !== undefined);
    host.morphs()?.open(host.framed(), at === undefined ? undefined : this.latenessOf(at));
  }

  drop(): void {
    const armed = this.disarm();
    if (armed) {
      this._host.dropped(armed.batch);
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

  arm(batch: Batch, now: boolean): void {
    const armed: Armed<Batch> = { batch };
    this._armed = armed;
    const view = this._host.view();
    if (now || !view?.requestAnimationFrame) {
      this.fire();
      return;
    }
    const fireThenDrain = () => {
      if (this._armed === armed) {
        this.fire();
        setTimeout(() => this._host.drain(), 0);
      }
    };
    const due = this._host.preciseNow(this._host.now()) + PREPARED_FRAME_MS;
    const frame = (time: number) => {
      if (this._armed !== armed) {
        return;
      }
      if (time < (armed.at === undefined ? due : armed.at + this._host.lag(time) - TOLD_FRAME_SLACK_MS)) {
        view.requestAnimationFrame(frame);
        return;
      }
      this._host.inFrame(fireThenDrain);
    };
    armed.timer = setTimeout(fireThenDrain, PREPARED_FIRE_LIMIT_MS);
    view.requestAnimationFrame(frame);
  }

  protected startOf({ at }: Armed<Batch>): number | undefined {
    const painted = this._host.now();
    const now = painted - this._host.lag();
    if (at !== undefined) {
      return Math.abs(now - at) <= TOLD_FRAME_SLACK_MS ? now : at;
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
    clearTimeout(armed?.timer);
    return armed;
  }

  protected latenessOf(at: number): () => number {
    return () => (this._host.now() - this._host.lag() - at) / 1000;
  }
}
