import { type DrawingPool, type DrawnAhead } from "./assetCacheTypes";

export type ForecastChange = "listed" | "drawn" | "ended";

export class DrawingsAhead {
  protected _pool?: DrawingPool;

  protected _predictedAfter?: number;

  predicted(linesShown: number | undefined): void {
    this._predictedAfter = linesShown;
  }

  follow(pool: DrawingPool): void {
    this._pool = pool;
  }

  forget(pool: DrawingPool | undefined): void {
    if (this._pool === pool) {
      this._pool = undefined;
    }
  }

  rankNow(rank: number): number {
    const listedAfter = this._pool?.listedAfter ?? this._predictedAfter ?? 0;
    const passed = Math.max(0, (this._predictedAfter ?? listedAfter) - listedAfter);
    return Math.max(1 + (rank % 1 || 0), rank - passed);
  }

  list(): DrawnAhead[] {
    return (this._pool?.keptAhead() ?? []).map(({ bytes, rank, shown }) => ({
      bytes,
      rank: this.rankNow(rank),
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
