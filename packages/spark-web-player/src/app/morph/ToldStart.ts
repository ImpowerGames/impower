export const FRAME_SECONDS = 1 / 60;

const EARLY_SLACK_SECONDS = 0.001;

export class ToldStart {
  protected _lateness?: () => number;

  protected _missed = false;

  set(lateness: (() => number) | undefined): void {
    this._lateness = lateness;
    this._missed = false;
  }

  setMissed(lateness: () => number): void {
    this._lateness = () => {
      const late = lateness();
      return late > FRAME_SECONDS ? late : 0;
    };
    this._missed = true;
  }

  get known(): boolean {
    return this._lateness !== undefined;
  }

  get late(): number {
    return this._lateness ? Math.max(this._missed ? 0 : FRAME_SECONDS, this._lateness()) : 0;
  }

  get early(): boolean {
    return this._lateness !== undefined && !this._missed && this._lateness() < FRAME_SECONDS - EARLY_SLACK_SECONDS;
  }
}
