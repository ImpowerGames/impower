import type AnimationHold from "../../../../spark-dom/src/classes/AnimationHold";
import type { LineStart } from "../../../../spark-dom/src/classes/AnimationHold";
import { tickAround } from "../../../../spark-dom/src/utils/tickWithPage";
import type { MorphPlayback } from "../morph/MorphPlayback";
import { pageHidden } from "../utils/pageFrame";
import type { PictureSwaps } from "./PictureSwaps";

export const PREPARED_FRAME_MS = 1000 / 60;

export const nextFire = (now: number, precise: number): number => now + PREPARED_FRAME_MS * Math.max(1, Math.ceil((precise - now) / PREPARED_FRAME_MS));

const FRAME_LIMIT_MS = 100;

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
  asked(): boolean;
  opened(start: number, late: number): void;
  marks: { fired(batch: Batch): void; dropped(batch: Batch): void };
  drain(): void;
}

interface Awaited {
  timer?: ReturnType<typeof setTimeout>;
  frame?: number;
}

interface Armed<Batch> extends Awaited {
  batch: Batch;
  due: number;
}

interface Opening extends Awaited {
  drawn?: number;
}

export class PreparedStart<Batch> {
  protected _armed?: Armed<Batch>;

  protected _opening?: Opening;

  protected _applied?: number;

  protected _line: LineStart = { behind: 0, told: false };
  get line(): LineStart {
    return this._line;
  }

  constructor(protected readonly _host: PreparedStartHost<Batch>) {}

  get pending(): boolean {
    return this._armed !== undefined;
  }

  get gated(): boolean {
    return this._applied !== undefined;
  }

  gate(): void {
    const host = this._host;
    const precise = host.preciseNow(host.now());
    const { drawn = Infinity } = this._opening ?? {};
    if (this._opening && (this.storyNow() > drawn || precise - host.lag(precise) > this._applied! + FRAME_LIMIT_MS)) {
      this.open();
    }
    const now = this.storyNow();
    const unframed = this.framesCome() ? nextFire(now, precise - host.lag(precise)) : this.lastFrame();
    const first = host.framed() ? now : unframed;
    this._applied ??= first;
    this._line = { behind: Math.max(0, first - this._applied), told: false };
    host.hold.gate(this._line);
    host.morphs()?.gate();
  }

  arm(batch: Batch, now: boolean, atOnce = false): void {
    const host = this._host;
    const precise = host.preciseNow(host.now());
    const armed: Armed<Batch> = { batch, due: precise - host.lag(precise) };
    this._armed = armed;
    host.hold.pose(host.root());
    host.posed();
    host.morphs()?.pose();
    tickAround(host.swaps.changing());
    if (now || !this.drawsFrames()) {
      this.fire(atOnce);
      return;
    }
    this.stopWaiting(this._opening);
    this._opening = undefined;
    if (!host.paused()) {
      this.awaitFire(armed);
    }
  }

  fire(atOnce = false): void {
    const armed = this._armed;
    this.stopWaiting(armed);
    this._armed = undefined;
    if (armed) {
      this._host.marks.fired(armed.batch);
      tickAround(this._host.swaps.starting());
      this._opening = { ...this._opening, drawn: this._host.framed() ? this.storyNow() : undefined };
    }
    if (!this._opening) {
      return;
    }
    if (atOnce || !this.waitsForFrame()) {
      this.open();
    } else if (armed) {
      this.awaitOpen(this._opening);
    }
  }

  drop(): void {
    const armed = this._armed;
    this.stopWaiting(armed);
    this.stopWaiting(this._opening);
    this._armed = undefined;
    this._opening = undefined;
    this._applied = undefined;
    this._line = { behind: 0, told: false };
    if (armed) {
      this._host.marks.dropped(armed.batch);
    }
  }

  resume(): void {
    if (!this.framesCome()) {
      this.fire();
    } else if (this._armed) {
      this.awaitFire(this._armed);
    } else if (this._opening) {
      this.awaitOpen(this._opening);
    }
  }

  protected get view(): Window | null | undefined {
    return this._host.root()?.ownerDocument.defaultView;
  }

  protected storyNow(): number {
    return this._host.now() - this._host.lag();
  }

  protected drawsFrames(): boolean {
    return !pageHidden(this._host.root()?.ownerDocument) && this.view?.requestAnimationFrame !== undefined;
  }

  protected framesCome(): boolean {
    return !this._host.paused() && this.drawsFrames();
  }

  protected waitsForFrame(): boolean {
    const host = this._host;
    const starts = host.hold.waiting || (host.morphs()?.bending().length ?? 0) > 0 || host.asked();
    return starts && this.framesCome();
  }

  protected awaitFire(armed: Armed<Batch>): void {
    const host = this._host;
    const fireThenDrain = () => {
      if (this._armed === armed && !host.paused()) {
        this.fire();
        setTimeout(() => host.drain(), 0);
      }
    };
    this.awaitFrame(armed, fireThenDrain, (time) => !(time < host.lag(time) + armed.due));
  }

  protected awaitOpen(opening: Opening): void {
    const open = () => {
      if (this._opening === opening && !this._host.paused()) {
        this.open();
      }
    };
    this.awaitFrame(opening, open, () => {
      const drawn = opening.drawn !== undefined;
      if (!drawn) {
        opening.drawn = this.storyNow();
        this.limitWait(opening, open);
      }
      return drawn;
    });
  }

  protected awaitFrame(awaited: Awaited, run: () => void, due: (time: number) => boolean): void {
    const view = this.view!;
    const frame = (time: number) => {
      awaited.frame = undefined;
      if (this._host.paused()) {
        return;
      }
      if (due(time)) {
        this._host.inFrame(run);
      } else {
        awaited.frame = view.requestAnimationFrame(frame);
      }
    };
    this.stopWaiting(awaited);
    this.limitWait(awaited, run);
    awaited.frame = view.requestAnimationFrame(frame);
  }

  protected limitWait(awaited: Awaited, run: () => void): void {
    clearTimeout(awaited.timer);
    awaited.timer = setTimeout(run, FRAME_LIMIT_MS);
  }

  protected open(): void {
    const host = this._host;
    const prepared = this._applied ?? this.storyNow();
    const { drawn = prepared } = this._opening ?? {};
    const applied = Math.min(prepared, drawn);
    this.stopWaiting(this._opening);
    this._opening = undefined;
    this._applied = undefined;
    this._line = { behind: 0, told: false };
    const start = Math.max(drawn, this.lastFrame());
    const lag = host.lag();
    tickAround(host.swaps.starting());
    const waited = host.hold.waiting;
    const late = start - applied;
    host.hold.open(start + lag, late);
    if (waited) {
      host.posed();
    }
    host.morphs()?.open(host.framed(), () => (this.storyNow() - start + PREPARED_FRAME_MS) / 1000);
    host.opened(start + lag, late);
  }

  protected lastFrame(): number {
    const host = this._host;
    if (host.framed()) {
      return this.storyNow() - PREPARED_FRAME_MS;
    }
    const now = host.now();
    const missed = host.paused() ? 0 : Math.floor((host.preciseNow(now) - now) / PREPARED_FRAME_MS);
    return this.storyNow() + missed * PREPARED_FRAME_MS;
  }

  protected stopWaiting(awaited: Awaited | undefined): void {
    clearTimeout(awaited?.timer);
    if (awaited?.frame !== undefined) {
      this.view?.cancelAnimationFrame?.(awaited.frame);
      awaited.frame = undefined;
    }
  }
}
