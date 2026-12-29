export interface BendClockHost {
  advance: (seconds: number) => void;
  timed: () => boolean;
  now: () => number;
}

export class BendClock {
  protected _seen?: number;

  protected _at?: number;

  protected _resumedAt?: number;
  get resumedAt(): number | undefined {
    return this._resumedAt;
  }

  constructor(protected _host: BendClockHost) {}

  clear(): void {
    this._seen = undefined;
    this._at = undefined;
    this._resumedAt = undefined;
  }

  update(elapsed: number): void {
    const seen = this._seen;
    this._seen = elapsed;
    const now = this._host.timed() ? this._host.now() : undefined;
    const since = now === undefined || this._resumedAt === undefined ? Infinity : (now - this._resumedAt) / 1000;
    this._resumedAt = undefined;
    this._at = now;
    if (seen !== undefined && elapsed > seen) {
      this._host.advance(Math.min(elapsed - seen, since));
    }
  }

  pause(at: number): void {
    if (this._at !== undefined) {
      this._host.advance((at - this._at) / 1000);
    }
  }

  resume(at: number): void {
    this._resumedAt = this._host.timed() ? at : undefined;
    this._at = this._resumedAt;
  }
}
