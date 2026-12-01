import type { ProgramAddress } from "../../compiler/types/ProgramAddress";
import type { Simulator, SimulatorSnapshot } from "../../runtime/Simulator";
import type { DecisionCursors, SiteCursor, Verdict } from "../../vm";

class SiteQueues<T> {
  readonly queues = new Map<ProgramAddress, T[]>();
  readonly taken = new Map<ProgramAddress, number>();

  push(site: ProgramAddress, value: T): void {
    const queue = this.queues.get(site);
    if (queue) {
      queue.push(value);
    } else {
      this.queues.set(site, [value]);
    }
  }

  waiting(site: ProgramAddress): boolean {
    return (this.taken.get(site) ?? 0) < (this.queues.get(site)?.length ?? 0);
  }

  take(site: ProgramAddress): T | null {
    if (!this.waiting(site)) {
      return null;
    }
    const at = this.taken.get(site) ?? 0;
    this.taken.set(site, at + 1);
    return this.queues.get(site)![at]!;
  }

  cursors(): SiteCursor[] {
    return [...this.taken].map(([site, taken]) => ({ site, taken }));
  }

  clear(): void {
    this.queues.clear();
    this.taken.clear();
  }
}

export class DecisionScript implements Simulator {
  protected _conditions = new SiteQueues<boolean>();
  protected _choices = new SiteQueues<ProgramAddress>();
  protected _taken = 0;

  set(verdicts: readonly Verdict[]): void {
    this._conditions.clear();
    this._choices.clear();
    this._taken = 0;
    this.extend(verdicts);
  }

  extend(verdicts: readonly Verdict[]): void {
    for (const verdict of verdicts) {
      if (verdict.kind === "condition") {
        this._conditions.push(verdict.site, verdict.value);
      } else {
        this._choices.push(verdict.site, verdict.choice);
      }
    }
  }

  cursors(): DecisionCursors {
    return {
      taken: this._taken,
      conditions: this._conditions.cursors(),
      choices: this._choices.cursors(),
    };
  }

  choiceWaiting(site: ProgramAddress): boolean {
    return this._choices.waiting(site);
  }

  takeChoice(site: ProgramAddress): ProgramAddress | null {
    return this.counted(this._choices.take(site));
  }

  readonly forceCondition = (site: ProgramAddress): boolean | null =>
    this.counted(this._conditions.take(site));

  readonly willForceCondition = (site: ProgramAddress): boolean =>
    this._conditions.waiting(site);

  readonly forceChoice = (): string | null => null;

  readonly willForceChoice = (): boolean => false;

  readonly saveSnapshot = (): SimulatorSnapshot => ({
    conditionPointer: Object.fromEntries(this._conditions.taken),
    choicePointer: Object.fromEntries(this._choices.taken),
  });

  protected counted<T>(value: T | null): T | null {
    if (value !== null) {
      this._taken += 1;
    }
    return value;
  }
}
