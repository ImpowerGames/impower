import type { Vm } from "@impower/sparkdown/src/vm";

export class TargetWatch {
  protected readonly _vm: Pick<Vm, "takeWriteSummary" | "trackWrites">;

  protected _running: { lost: boolean } | undefined;

  protected _wrote: boolean | undefined;
  get wrote(): boolean | undefined {
    return this._wrote;
  }

  protected _visits: string | undefined;
  get visits(): string | undefined {
    return this._visits;
  }

  constructor(vm: Pick<Vm, "takeWriteSummary" | "trackWrites">) {
    this._vm = vm;
  }

  start(): void {
    if (this._running) {
      return;
    }
    this._running = { lost: false };
    this._vm.trackWrites("off");
    this._vm.trackWrites("on");
  }

  lose(): void {
    if (this._running) {
      this._running.lost = true;
    }
  }

  forget(): void {
    this._wrote = undefined;
    this._visits = undefined;
  }

  end(): void {
    const running = this._running;
    if (!running) {
      return;
    }
    this._running = undefined;
    const summary = this._vm.takeWriteSummary();
    this._vm.trackWrites("off");
    if (running.lost) {
      this.forget();
      return;
    }
    this._visits = summary.visits.join(",");
    this._wrote =
      summary.globals.length > 0 ||
      summary.tables.length > 0 ||
      summary.captures > 0 ||
      summary.random;
  }

  abandon(): void {
    if (this._running) {
      this.end();
      this.forget();
    }
  }
}
