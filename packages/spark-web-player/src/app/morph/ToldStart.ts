export const FRAME_SECONDS = 1 / 60;

const EARLY_SLACK_SECONDS = 0.001;

export class ToldStart {
  protected _lateness?: () => number;

  set(lateness: (() => number) | undefined): void {
    this._lateness = lateness;
  }

  get known(): boolean {
    return this._lateness !== undefined;
  }

  get late(): number {
    return this._lateness ? Math.max(FRAME_SECONDS, this._lateness()) : 0;
  }

  get early(): boolean {
    return this._lateness !== undefined && this._lateness() < FRAME_SECONDS - EARLY_SLACK_SECONDS;
  }
}
