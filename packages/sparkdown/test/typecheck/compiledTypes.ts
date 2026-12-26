import { afterAll } from "vitest";
import { createNodeAnalysisBackend } from "../../src/analysis-backend/node-loader";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { modeFromName } from "../../src/compiler/typecheck/bridge/LuauDocumentChecker";
import type { AnalysisStats } from "../../src/compiler/typecheck/bridge/SparkdownAnalysis";
import { SparkdownTypechecker } from "../../src/compiler/typecheck/bridge/SparkdownTypechecker";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { placeTypeDiagnostics } from "../../src/compiler/validators/opaque/typeCheck";
import { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import { withTypeDiagnostics } from "../../src/typecheck/typeDiagnostics";

const live: ProgramTypeChecks[] = [];
let shared: ProgramTypeChecks | undefined;

afterAll(async () => {
  shared = undefined;
  await Promise.all(live.splice(0).map((checks) => checks.dispose()));
});

export function newTypeChecks(): ProgramTypeChecks {
  const checks = new ProgramTypeChecks(createNodeAnalysisBackend(), { checkDeadlineMs: 60_000 });
  live.push(checks);
  return checks;
}

export async function withTypes(
  compiler: SparkdownCompiler,
  program: SparkProgram,
  checks: ProgramTypeChecks = (shared ??= newTypeChecks()),
): Promise<{ program: SparkProgram; stats: AnalysisStats | undefined }> {
  const outcome = await checks.check(compiler.validation.typeCheckRequest(program)!);
  if (outcome.status !== "checked") throw new Error(outcome.status === "unavailable" ? outcome.message : outcome.status);
  return {
    program: { ...program, diagnostics: withTypeDiagnostics(program.diagnostics, outcome.diagnostics) },
    stats: outcome.stats,
  };
}

export async function compileTyped(
  compiler: SparkdownCompiler,
  uri: string,
  checks?: ProgramTypeChecks,
): Promise<{ program: SparkProgram; stats: AnalysisStats | undefined }> {
  return withTypes(compiler, compiler.compile({ textDocument: { uri } }).program, checks);
}

export async function unknownGlobalsIn(text: string): Promise<string[]> {
  const uri = "inmemory:///main.sd";
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = await compileTyped(compiler, uri);
  return Object.values(program.diagnostics ?? {})
    .flat()
    .filter(({ code }) => code === "UnknownSymbol")
    .map(({ range, message }) => `${range.start.line}: ${typeof message === "string" ? message : message.value}`);
}

export class PortedTypeChecks {
  readonly typechecker = new SparkdownTypechecker();

  check(compiler: SparkdownCompiler, program: SparkProgram): Record<string, SparkDiagnostic[]> {
    const request = compiler.validation.typeCheckRequest(program)!;
    this.typechecker.beginCompile(request.globalNames, request.definitionNames);
    const documents = request.documents.map(({ uri, version, text, tree, mode, cache }) => ({
      uri,
      version,
      diagnostics: this.typechecker.checkDocument(uri, text, tree, modeFromName(mode)!, cache),
    }));
    this.typechecker.endCompile();
    return placeTypeDiagnostics(request, documents);
  }
}
