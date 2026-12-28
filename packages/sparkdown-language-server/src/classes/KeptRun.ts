import type { SparkDiagnostic } from "@impower/sparkdown/src/compiler/types";
import type { ReplacedText } from "../utils/replacedText";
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

  edited(uri: string, replaced: ReplacedText[]): void {
    this.replace(uri, moveDiagnostics(this.in(uri), uri, replaced));
  }

  forget(uri: string): void {
    this.diagnostics.delete(uri);
  }
}
