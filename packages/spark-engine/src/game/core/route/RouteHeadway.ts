export class RouteHeadway {
  protected _exploring = false;

  protected _count = 0;
  get count(): number {
    return this._count;
  }

  explore<R>(boundedRun: () => R): R {
    this._exploring = true;
    try {
      return boundedRun();
    } finally {
      this._exploring = false;
    }
  }

  noteProgress(): void {
    if (this._exploring) {
      this._count++;
    }
  }

  noteStep(): void {
    this._count++;
  }
}
