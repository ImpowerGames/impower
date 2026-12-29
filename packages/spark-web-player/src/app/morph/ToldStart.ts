const FRAME_SECONDS = 1 / 60;

export class ToldStart {
  protected _lateness?: () => number;

  set(lateness: (() => number) | undefined): void {
    this._lateness = lateness;
  }

  setMissed(lateness: () => number): void {
    this._lateness = () => {
      const late = lateness();
      return late > FRAME_SECONDS ? late : 0;
    };
  }

  get known(): boolean {
    return this._lateness !== undefined;
  }

  get late(): number {
    return Math.max(0, this._lateness?.() ?? 0);
  }

  get early(): boolean {
    return (this._lateness?.() ?? 0) < 0;
  }
}
