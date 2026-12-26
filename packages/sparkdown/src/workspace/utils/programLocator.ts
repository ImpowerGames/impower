import type { Port1MessageConnection } from "@impower/jsonrpc/src/browser/classes/Port1MessageConnection";
import {
  LocateProgramMessage,
  type LocateQuery,
} from "../../compiler/messages/compilationMessages";
import type {
  AsyncProgramLocator,
  LineBeat,
  ProgramAddress,
  SourceLocation,
} from "../../compiler/types/programAddress";
import type { SparkProgram } from "../../compiler/types/programTypes";
import { unlessRestarted } from "./compilerRestart";

export function programLocator(
  connection: () => Port1MessageConnection,
  program: SparkProgram,
): AsyncProgramLocator {
  const ask = async (query: LocateQuery) => {
    try {
      const [answer] = await connection().sendRequest(
        LocateProgramMessage.type,
        { program: program.uri, queries: [query] },
      );
      return answer ?? undefined;
    } catch (e) {
      unlessRestarted(e);
      return undefined;
    }
  };
  return {
    addressAt: async (uri, line, query) =>
      (await ask({ addressAt: { uri, line, query } })) as
        | ProgramAddress
        | undefined,
    locationOf: async (address) =>
      (await ask({ locationOf: address })) as SourceLocation | undefined,
    beatAt: async (uri, line, query) =>
      (await ask({ beatAt: { uri, line, query } })) as LineBeat | undefined,
  };
}
