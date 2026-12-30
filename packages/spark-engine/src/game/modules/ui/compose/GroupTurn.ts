export class GroupTurn {
  protected _open = false;

  protected _followers: (() => void)[] = [];

  get open(): boolean {
    return this._open;
  }

  run(work: () => void): void {
    this._followers = [];
    this._open = true;
    try {
      work();
    } finally {
      this._open = false;
    }
  }

  after(work: () => void): void {
    if (this._open) {
      this._followers.push(work);
    } else {
      work();
    }
  }

  runFollowers(): void {
    this._followers.splice(0).forEach((follow) => follow());
  }
}
