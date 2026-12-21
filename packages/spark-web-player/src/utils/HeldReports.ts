export const REPORT_HOLD_LIMIT_MS = 250;

export interface HeldReportsHost {
  batchWaiting: () => boolean;
  nextFrame: (run: () => void) => void;
}

export class HeldReports {
  protected _holding = false;

  protected _held = new Map<string, () => void>();

  protected _limit?: ReturnType<typeof setTimeout>;

  protected _displays = 0;

  constructor(protected _host: HeldReportsHost) {}

  hold(): number {
    this._displays += 1;
    this._holding = true;
    return this._displays;
  }

  report(name: string, run: () => void): void {
    if (!this._holding) {
      run();
      return;
    }
    this._held.delete(name);
    this._held.set(name, run);
    this._limit ??= setTimeout(() => this.release(), REPORT_HOLD_LIMIT_MS);
  }

  releaseOnceShown(display = this._displays): void {
    const check = () => {
      if (display !== this._displays || !this._holding) {
        return;
      }
      if (this._host.batchWaiting()) {
        this._host.nextFrame(check);
        return;
      }
      setTimeout(() => {
        if (display === this._displays) {
          this.release();
        }
      }, 0);
    };
    this._host.nextFrame(check);
  }

  release(): void {
    this._holding = false;
    clearTimeout(this._limit);
    this._limit = undefined;
    const held = [...this._held.values()];
    this._held.clear();
    for (const run of held) {
      run();
    }
  }
}
