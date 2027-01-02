const LONGEST_GAP_SECONDS = 0.1;

const LEAST_GROWTH = 0.5;

const MOST_GROWTH = 2;

const RESTED_FRAMES = 2;

export interface Growth {
  x: number;
  y: number;
}

const extrapolated = (before: number, now: number): number => Math.max(LEAST_GROWTH, Math.min(MOST_GROWTH, 2 - before / now));

export class ResizeAhead {
  protected _size?: { width: number; height: number; at: number };

  protected _growth?: Growth;

  protected _seen = 0;

  protected _unchanged = RESTED_FRAMES;

  see({ width, height }: { width: number; height: number }, now: number): void {
    const last = this._size;
    if (last && last.width === width && last.height === height) return;
    const gap = last ? now - last.at : 0;
    this._growth = last && gap > 0 && gap <= LONGEST_GAP_SECONDS ? { x: extrapolated(last.width, width), y: extrapolated(last.height, height) } : undefined;
    this._size = { width, height, at: now };
    this._seen = now;
    this._unchanged = last ? 0 : RESTED_FRAMES;
  }

  frame(now: number): void {
    if (now <= this._seen || this.rested) return;
    this._seen = now;
    this._unchanged += 1;
    if (this.rested) this._growth = undefined;
  }

  get rested(): boolean {
    return this._unchanged >= RESTED_FRAMES;
  }

  growth(now: number): Growth | undefined {
    return this._size?.at === now ? this._growth : undefined;
  }
}
