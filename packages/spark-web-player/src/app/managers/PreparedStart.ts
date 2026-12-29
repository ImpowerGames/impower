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
    const now = host.now() - host.lag();
    const at = armed.at !== undefined && Math.abs(now - armed.at) <= TOLD_FRAME_SLACK_MS ? now : armed.at;
    host.hold.open(at === undefined ? undefined : at + host.lag());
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
    if (this._armed) {
      this._armed.at = at;
    } else if (!this._host.framed()) {
      this._host.morphs()?.told.setMissed(this.latenessOf(at));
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
