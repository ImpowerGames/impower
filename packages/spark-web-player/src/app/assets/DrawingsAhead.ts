import { type DrawingPool, type DrawnAhead } from "./assetCacheTypes";

export type ForecastChange = "listed" | "drawn" | "ended";

export class DrawingsAhead {
  protected _pool?: DrawingPool;

  protected _linesSinceListed = 0;

  passLine(): void {
    this._linesSinceListed += 1;
  }

  follow(pool: DrawingPool, change: ForecastChange): void {
    this._pool = pool;
    if (change === "listed") {
      this._linesSinceListed = 0;
    }
  }

  forget(pool: DrawingPool | undefined): void {
    if (this._pool === pool) {
      this._pool = undefined;
    }
  }

  lineOf(distance: number): number {
    return Math.max(1, distance - this._linesSinceListed);
  }

  list(): DrawnAhead[] {
    return (this._pool?.keptAhead() ?? []).map(({ bytes, distance, shown }) => ({
      bytes,
      distance: this.lineOf(distance),
      shown,
    }));
  }

  bytes(): number {
    return this.list().reduce((sum, { bytes, shown }) => sum + (shown ? 0 : bytes), 0);
  }

  makeRoom(): void {
    this._pool?.makeRoom();
  }
}
