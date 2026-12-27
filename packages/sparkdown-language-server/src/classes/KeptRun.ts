import type { SparkDiagnostic } from "@impower/sparkdown/src/compiler/types";
import type { LineEdit } from "../utils/lineEdits";
import { moveDiagnostics } from "../utils/movedDiagnostics";

export class KeptRun {
  constructor(
    readonly entry: string,
    readonly files: number,
    private readonly diagnostics: Map<string, SparkDiagnostic[]>,
  ) {}

  uris(): string[] {
    return [...this.diagnostics.keys()];
  }

  in(uri: string): SparkDiagnostic[] {
    return this.diagnostics.get(uri) ?? [];
  }

  replace(uri: string, diagnostics: SparkDiagnostic[]): void {
    this.diagnostics.set(uri, diagnostics);
  }

  edited(uri: string, lines: LineEdit[]): void {
    const own = this.diagnostics.get(uri);
    if (own) this.diagnostics.set(uri, moveDiagnostics(own, uri, lines));
  }

  forget(uri: string): void {
    this.diagnostics.delete(uri);
  }
}
