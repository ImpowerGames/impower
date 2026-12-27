import { type Reference } from "@impower/sparkdown/src/compiler/documents";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { type SparkdownLanguageServerWorkspace } from "../../classes/SparkdownLanguageServerWorkspace";
import { flowNames } from "./flowNames";
import { resolveSymbolId } from "./resolveSymbolId";
import { type ReferencesWorkspace } from "./walkReferences";

export const referenceIds = (
  workspace: ReferencesWorkspace & Pick<SparkdownLanguageServerWorkspace, "uris" | "compilerConfig">,
  program: SparkProgram | undefined,
) => {
  const flowNamed = flowNames(workspace);
  return (
    ids: readonly string[] | undefined,
    reference: Reference | undefined,
    flowPath: readonly string[],
  ): string[] => {
    const flow = reference && flowNamed(reference, flowPath);
    const written = reference?.symbolIds?.[0];
    const resolve = (id: string) => {
      if (flow !== undefined && (id === written || `.${id}` === written)) {
        return flow;
      }
      if (id.startsWith(".")) {
        return reference?.declaration ? [...flowPath, id.slice(1)].join(".") : null;
      }
      return resolveSymbolId(id, reference, program, workspace.compilerConfig);
    };
    return [...new Set((ids ?? []).map(resolve))].filter((id): id is string => !!id);
  };
};
