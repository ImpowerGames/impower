import type { Diagnostic } from "@impower/sparkdown/src/vm";

const NONE: ReadonlySet<Diagnostic> = new Set();

export class WarningsInOrder {
  protected _ordering = false;

  protected _reported = 0;

  during<R>(ordering: boolean, run: () => R): R {
    this._reported = 0;
    this._ordering = ordering;
    try {
      return run();
    } catch (e) {
      this._reported = 0;
      throw e;
    } finally {
      this._ordering = false;
    }
  }

  reportNow(warnings: readonly Diagnostic[]): readonly Diagnostic[] {
    if (!this._ordering) {
      return [];
    }
    this._reported += warnings.length;
    return warnings;
  }

  takeReported(diagnostics: readonly Diagnostic[]): ReadonlySet<Diagnostic> {
    const count = this._reported;
    this._reported = 0;
    return count === 0
      ? NONE
      : new Set(
          diagnostics
            .filter(({ severity }) => severity === "warning")
            .slice(0, count),
        );
  }
}
