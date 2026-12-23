import type { DeclarationDiagnostic } from "@impower/sparkdown/src/vm";
import { ErrorType } from "../enums/ErrorType";
import type { ProgramView } from "../program/ProgramView";
import type { ScriptLocation } from "../types/ScriptLocation";

interface DeclarationReporterHost {
  report(
    message: string,
    type: ErrorType,
    location: ScriptLocation | null,
    endsStory: boolean,
  ): void;
  reportWarnings(warnings: readonly DeclarationDiagnostic[]): void;
}

export class DeclarationReporter {
  protected _held: readonly DeclarationDiagnostic[] = [];

  constructor(
    protected readonly _view: Pick<
      ProgramView,
      "scriptLocationOf" | "documentLocation" | "reportsErrorAt"
    >,
    protected readonly _host: DeclarationReporterHost,
  ) {}

  hold(diagnostics: readonly DeclarationDiagnostic[]): void {
    this._held = diagnostics;
  }

  reportHeld(): void {
    this.report(this._held);
  }

  report(diagnostics: readonly DeclarationDiagnostic[]): void {
    this._held = [];
    for (const { severity, message, declaration } of diagnostics) {
      const location = this._view.scriptLocationOf(declaration) ?? null;
      if (
        severity === "error" &&
        !this._view.reportsErrorAt(this._view.documentLocation(location))
      ) {
        this._host.report(message, ErrorType.Error, location, false);
      }
    }
    this._host.reportWarnings(
      diagnostics.filter(({ severity }) => severity === "warning"),
    );
  }
}
