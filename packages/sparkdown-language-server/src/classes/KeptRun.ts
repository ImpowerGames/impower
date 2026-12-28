import type { SparkDiagnostic } from "@impower/sparkdown/src/compiler/types";
import type { LineEdit } from "../utils/lineEdits";
import { moveDiagnostics } from "../utils/movedDiagnostics";

export class KeptRun {
  private readonly diagnostics = new Map<string, SparkDiagnostic[]>();

  constructor(
    readonly entry: string,
    readonly files: number,
  ) {}

  uris(): string[] {
    return [...this.diagnostics.keys()];
  }

  in(uri: string): SparkDiagnostic[] {
    return this.diagnostics.get(uri) ?? [];
  }

  replace(uri: string, diagnostics: SparkDiagnostic[]): void {
    if (diagnostics.length > 0) this.diagnostics.set(uri, diagnostics);
    else this.diagnostics.delete(uri);
  }

  edited(uri: string, lines: LineEdit[]): void {
    this.replace(uri, moveDiagnostics(this.in(uri), uri, lines));
  }

  forget(uri: string): void {
    this.diagnostics.delete(uri);
  }
}
