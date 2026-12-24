import type { CompiledProgramParams, CompileProgramParams } from "../compiler/messages/compilationMessages";
import type { SparkdownCompiler } from "../compiler/SparkdownCompiler";
import type { ProgramTypeChecks } from "./ProgramTypeChecks";
import { withTypeDiagnostics } from "./typeDiagnostics";

export async function compileWithTypes(
  compiler: SparkdownCompiler,
  params: CompileProgramParams,
  checks: ProgramTypeChecks,
): Promise<CompiledProgramParams> {
  const result = compiler.compile(params);
  const request = compiler.validation.typeCheckRequest(result.program);
  if (!request) throw new Error("The compile left nothing to check types with, because its configuration skips validation");
  const outcome = await checks.check(request);
  if (outcome.status === "superseded") throw new Error("A newer check replaced the type check of this compile");
  if (outcome.status === "unavailable") throw new Error(outcome.message);
  const diagnostics = withTypeDiagnostics(result.program.diagnostics, outcome.diagnostics);
  return { ...result, types: "checked", program: { ...result.program, diagnostics } };
}
