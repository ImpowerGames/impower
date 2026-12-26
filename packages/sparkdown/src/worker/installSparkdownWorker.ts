import { MessageConnection } from "@impower/jsonrpc/src/browser/classes/MessageConnection";
import { AddCompilerFileMessage } from "../compiler/messages/lifecycleMessages";
import { CompileProgramMessage } from "../compiler/messages/compilationMessages";
import { PreviewCompileProgramMessage } from "../compiler/messages/compilationMessages";
import { CompilerInitializedMessage } from "../compiler/messages/lifecycleMessages";
import { CompilerInitializeMessage } from "../compiler/messages/lifecycleMessages";
import { ConfigureCompilerMessage } from "../compiler/messages/lifecycleMessages";
import { LocateProgramMessage } from "../compiler/messages/compilationMessages";
import { RemoveCompilerFileMessage } from "../compiler/messages/lifecycleMessages";
import { SelectCompilerDocumentMessage } from "../compiler/messages/lifecycleMessages";
import { UpdateCompilerDocumentMessage } from "../compiler/messages/lifecycleMessages";
import { UpdateCompilerFileMessage } from "../compiler/messages/lifecycleMessages";
import { SparkdownCompiler } from "../compiler/SparkdownCompiler";
import type { SparkProgram } from "../compiler/types/programTypes";
import type { ProgramVmBackend } from "../program/ProgramVmBackend";
import { answerLocateQueries } from "../compiler/workspace/programLocator";
import { programSummary } from "../compiler/workspace/programSummary";
import { ProgramTransportEncoder } from "../workspace/utils/programTransport";
import { installTypeChecks, type TypeAnalysisOptions } from "./installTypeChecks";

export interface SparkdownWorkerOptions {
  summarize?: boolean;
  vmBackend?: ProgramVmBackend;
  typeAnalysis?: TypeAnalysisOptions;
}

function forgetMissing(
  compiledPrograms: Map<string, SparkProgram>,
  compiler: SparkdownCompiler,
) {
  for (const uri of [...compiledPrograms.keys()]) {
    if (!compiler.documents.has(uri)) {
      compiledPrograms.delete(uri);
    }
  }
}

export function installSparkdownWorker(
  connection: MessageConnection,
  options: SparkdownWorkerOptions = {},
) {
  console.log("running sparkdown-compiler v1.0");

  const transport = new ProgramTransportEncoder();
  const compiler = new SparkdownCompiler(options.vmBackend);
  const state = {
    compiler,
    typeChecks: options.typeAnalysis && installTypeChecks(connection, compiler, options.typeAnalysis),
    encodeProgram: (program: SparkProgram) => transport.encode(program),
  };
  let producedStory = false;
  const compiledPrograms = new Map<string, SparkProgram>();
  const noteStory = (params: { produced: boolean }) => {
    producedStory = params.produced;
  };
  state.compiler.addEventListener("compiler/didCompile", noteStory);
  state.compiler.addEventListener("compiler/didPreviewCompile", noteStory);
  const answer = <R extends { program?: SparkProgram; checkpoint?: string }>(
    result: R,
  ): R => {
    if (!result.program) {
      return result;
    }
    if (options.summarize) {
      const { checkpoint: _checkpoint, ...rest } = result;
      return {
        ...rest,
        program: programSummary(result.program, producedStory),
      } as R;
    }
    return { ...result, program: state.encodeProgram(result.program) };
  };

  connection.addEventListener("message", (e: MessageEvent) => {
    const message = e.data;
    if (message) {
      if (CompilerInitializeMessage.type.is(message)) {
        const { profilerId } = message.params;
        state.compiler.profilerId = profilerId;
        connection.sendResponse(message, {});
        connection.sendNotification(CompilerInitializedMessage.type, {});
        return;
      }
      if (ConfigureCompilerMessage.type.is(message)) {
        connection.sendResponse(message, () => {
          const result = state.compiler.configure(message.params);
          forgetMissing(compiledPrograms, compiler);
          return result;
        });
        return;
      }
      if (AddCompilerFileMessage.type.is(message)) {
        connection.sendResponse(message, () =>
          state.compiler.addFile(message.params),
        );
        return;
      }
      if (UpdateCompilerFileMessage.type.is(message)) {
        connection.sendResponse(message, () =>
          state.compiler.updateFile(message.params),
        );
        return;
      }
      if (RemoveCompilerFileMessage.type.is(message)) {
        compiledPrograms.delete(message.params.file.uri);
        state.typeChecks?.forget(message.params.file.uri);
        connection.sendResponse(message, () =>
          state.compiler.removeFile(message.params),
        );
        return;
      }
      if (UpdateCompilerDocumentMessage.type.is(message)) {
        connection.sendResponse(message, () =>
          state.compiler.updateDocument(message.params),
        );
      }
      if (CompileProgramMessage.type.is(message)) {
        connection.sendResponse(message, () => {
          producedStory = false;
          const result = state.compiler.compile(message.params);
          if (result.program?.uri) {
            compiledPrograms.set(result.program.uri, result.program);
          }
          return answer({
            ...result,
            typeCheck: state.typeChecks?.begin(result.program),
            builtinGlobalNames: state.compiler.builtinGlobalNames(),
            builtinTypeNames: state.compiler.builtinTypeNames(),
          });
        });
        return;
      }
      if (PreviewCompileProgramMessage.type.is(message)) {
        connection.sendResponse(message, () => {
          producedStory = false;
          const result = state.compiler.previewCompile(message.params);
          return answer(result);
        });
        return;
      }
      if (LocateProgramMessage.type.is(message)) {
        connection.sendResponse(message, () =>
          answerLocateQueries(
            compiledPrograms.get(message.params.program),
            message.params.queries,
          ),
        );
        return;
      }
      if (SelectCompilerDocumentMessage.type.is(message)) {
        connection.sendResponse(message, () => {
          const result = state.compiler.selectDocument(message.params);
          if (options.summarize) {
            const { checkpoint: _checkpoint, ...rest } = result;
            return rest;
          }
          return result;
        });
        return;
      }
    }
  });

  return state;
}
