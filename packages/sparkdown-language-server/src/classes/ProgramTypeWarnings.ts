import { type SparkDiagnostic, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { SparkdownDocumentContentChangeEvent } from "@impower/sparkdown/src/compiler/documents";
import type { CheckedTypesParams } from "@impower/sparkdown/src/typecheck/typecheckMessages";
import { typeDiagnosticsIn, withTypeDiagnostics } from "@impower/sparkdown/src/typecheck/typeDiagnostics";
import { moveDiagnostics } from "../utils/movedDiagnostics";
import { DocumentEdits } from "./DocumentEdits";

export class ProgramTypeWarnings {
  private readonly pending = new Map<string, { typeCheck: number; program: SparkProgram; since: number }>();
  private readonly logs = new Map<string, DocumentEdits>();

  constructor(private readonly sourcesOf: (program: SparkProgram) => Record<string, number> | undefined) {}

  opened(uri: string, version: number): void {
    this.logs.set(uri, new DocumentEdits(version));
  }

  edited(uri: string, version: number, changes: SparkdownDocumentContentChangeEvent[]): void {
    this.logs.get(uri)?.add(version, changes);
  }

  closed(uri: string): void {
    this.logs.delete(uri);
  }

  private move(uri: string, warnings: SparkDiagnostic[], previous: SparkProgram, program: SparkProgram): SparkDiagnostic[] {
    const from = previous.scripts?.[uri];
    const to = program.scripts?.[uri];
    if (from === undefined || to === undefined) return [];
    if (this.sourcesOf(previous)?.[uri] !== this.sourcesOf(program)?.[uri]) return [];
    if (from === to) return warnings;
    const log = this.logs.get(uri);
    if (!log || from < log.floor || to < from) return [];
    return log
      .since(from)
      .filter(({ version }) => version <= to)
      .reduce((moved, { changes }) => moveDiagnostics(moved, uri, changes), warnings);
  }

  expect(program: SparkProgram | undefined, typeCheck: number | undefined, since: number): void {
    if (!program) return;
    if (typeCheck === undefined) this.pending.delete(program.uri);
    else this.pending.set(program.uri, { typeCheck, program, since });
  }

  expects(uri: string): boolean {
    return this.pending.has(uri);
  }

  carry(program: SparkProgram, previous: SparkProgram | undefined): void {
    if (!previous || previous === program || this.pending.get(program.uri)?.program !== program) return;
    const carried = Object.entries(typeDiagnosticsIn(previous.diagnostics)).map(
      ([uri, own]) => [uri, this.move(uri, own, previous, program)] as const,
    );
    program.diagnostics = withTypeDiagnostics(program.diagnostics, Object.fromEntries(carried));
  }

  settle({ program: uri, typeCheck, diagnostics }: CheckedTypesParams): { program: SparkProgram; uris: string[]; since: number } | undefined {
    const waiting = this.pending.get(uri);
    if (waiting?.typeCheck !== typeCheck) return undefined;
    this.pending.delete(uri);
    const { program, since } = waiting;
    const before = Object.keys(typeDiagnosticsIn(program.diagnostics));
    program.diagnostics = withTypeDiagnostics(program.diagnostics, diagnostics);
    return { program, uris: [...new Set([...before, ...Object.keys(diagnostics)])], since };
  }

  forget(uri: string): void {
    this.pending.delete(uri);
  }

  clear(): void {
    this.pending.clear();
  }
}
