export interface Hold {
  readonly ahead: boolean;
  release(): boolean;
}

export class Holders {
  protected shownHolds = 0;
  protected aheadHolds = 0;

  hold(ahead: boolean): Hold {
    if (ahead) this.aheadHolds += 1;
    else this.shownHolds += 1;
    let held = true;
    return {
      ahead,
      release: () => {
        if (!held) return false;
        held = false;
        if (ahead) this.aheadHolds -= 1;
        else this.shownHolds -= 1;
        return true;
      },
    };
  }

  get idle(): boolean {
    return this.shownHolds === 0 && this.aheadHolds === 0;
  }

  get shown(): boolean {
    return this.shownHolds > 0;
  }
}
