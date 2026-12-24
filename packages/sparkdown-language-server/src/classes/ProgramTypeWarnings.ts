import { type SparkDiagnostic, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { SparkdownDocumentContentChangeEvent } from "@impower/sparkdown/src/compiler/documents";
import type { CheckedTypesParams } from "@impower/sparkdown/src/typecheck/typecheckMessages";
import { typeDiagnosticsIn, withTypeDiagnostics } from "@impower/sparkdown/src/typecheck/typeDiagnostics";
import { moveDiagnostics } from "../utils/movedDiagnostics";

interface EditLog {
  floor: number;
  edits: { version: number; changes: readonly SparkdownDocumentContentChangeEvent[] }[];
}

const KEPT_EDITS = 512;

export class ProgramTypeWarnings {
  private readonly pending = new Map<string, { typeCheck: number; program: SparkProgram }>();
  private readonly logs = new Map<string, EditLog>();

  constructor(private readonly sourcesOf: (program: SparkProgram) => Record<string, number> | undefined) {}

  opened(uri: string, version: number): void {
    this.logs.set(uri, { floor: version, edits: [] });
  }

  edited(uri: string, version: number, changes: readonly SparkdownDocumentContentChangeEvent[]): void {
    const log = this.logs.get(uri);
    if (!log) return;
    log.edits.push({ version, changes });
    if (log.edits.length > KEPT_EDITS) log.floor = log.edits.shift()!.version;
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
    return log.edits
      .filter(({ version }) => version > from && version <= to)
      .reduce((moved, { changes }) => moveDiagnostics(moved, uri, changes), warnings);
  }

  expect(program: SparkProgram | undefined, typeCheck: number | undefined): void {
    if (!program) return;
    if (typeCheck === undefined) this.pending.delete(program.uri);
    else this.pending.set(program.uri, { typeCheck, program });
  }

  carry(program: SparkProgram, previous: SparkProgram | undefined): void {
    if (!previous || previous === program || this.pending.get(program.uri)?.program !== program) return;
    const carried = Object.entries(typeDiagnosticsIn(previous.diagnostics)).map(
      ([uri, own]) => [uri, this.move(uri, own, previous, program)] as const,
    );
    program.diagnostics = withTypeDiagnostics(program.diagnostics, Object.fromEntries(carried));
  }

  settle({ program: uri, typeCheck, diagnostics }: CheckedTypesParams): { program: SparkProgram; uris: string[] } | undefined {
    const waiting = this.pending.get(uri);
    if (waiting?.typeCheck !== typeCheck) return undefined;
    this.pending.delete(uri);
    const { program } = waiting;
    const before = Object.keys(typeDiagnosticsIn(program.diagnostics));
    program.diagnostics = withTypeDiagnostics(program.diagnostics, diagnostics);
    return { program, uris: [...new Set([...before, ...Object.keys(diagnostics)])] };
  }

  forget(uri: string): void {
    this.pending.delete(uri);
  }

  clear(): void {
    this.pending.clear();
  }
}
