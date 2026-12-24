import type { MessageConnection } from "@impower/jsonrpc/src/browser/classes/MessageConnection";
import type { AnalysisBackend } from "../analysis-backend/contract";
import type { AnalysisLoad } from "../analysis-backend/worker-loader";
import type { SparkdownCompiler } from "../compiler/SparkdownCompiler";
import type { SparkProgram } from "../compiler/types/programTypes";
import type { TypeCheckRequest } from "../compiler/validators/opaque/typeCheck";
import { ProgramTypeChecks, type ProgramTypeChecksOptions } from "../typecheck/ProgramTypeChecks";
import { CheckedTypesMessage, TypeAtMessage } from "../typecheck/typecheckMessages";

export interface TypeAnalysisOptions extends ProgramTypeChecksOptions {
  backend: AnalysisBackend & { readonly load?: AnalysisLoad };
}

export interface InstalledTypeChecks {
  begin(program: SparkProgram | undefined): number | undefined;
  forget(program: string): void;
  dispose(): Promise<void>;
}

export function installTypeChecks(
  connection: MessageConnection,
  compiler: SparkdownCompiler,
  { backend, ...options }: TypeAnalysisOptions,
): InstalledTypeChecks {
  const checks = new ProgramTypeChecks(backend, options);
  let begun = 0;
  compiler.validation.checksTypesSeparately = true;

  const run = async (request: TypeCheckRequest, typeCheck: number) => {
    const outcome = await checks.check(request);
    if (outcome.status === "superseded") return;
    connection.sendNotification(CheckedTypesMessage, {
      program: request.program,
      typeCheck,
      ...outcome,
      ...(backend.load ? { load: backend.load } : {}),
    });
  };

  connection.addEventListener("message", ({ data: message }: MessageEvent) => {
    if (TypeAtMessage.isRequest(message)) {
      connection.sendResponse(message, () => checks.typeAt(message.params));
    }
  });

  return {
    begin(program) {
      const request = program && compiler.validation.typeCheckRequest(program);
      if (!request) return undefined;
      const typeCheck = ++begun;
      void run(request, typeCheck);
      return typeCheck;
    },
    forget(program) {
      void checks.forget(program);
    },
    dispose: () => checks.dispose(),
  };
}
