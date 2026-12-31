const ASK_AHEAD_MS = 100;

export class WordsPaint {
  protected _asked = false;

  protected _painted = false;

  protected _clickedBefore = false;

  constructor(protected readonly _ask: () => Promise<unknown>) {}

  approach(leftMS: number): void {
    if (this._asked || leftMS > ASK_AHEAD_MS) {
      return;
    }
    this._asked = true;
    void this._ask().then(() => {
      this._painted = true;
    });
  }

  clicked(): void {
    this._clickedBefore = !this._painted;
  }

  finishes(): boolean {
    const clicked = this._clickedBefore;
    this._clickedBefore = false;
    return this._painted && !clicked;
  }
}
