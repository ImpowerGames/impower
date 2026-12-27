import { type Reference } from "@impower/sparkdown/src/compiler/documents";
import { walkReferences, type ReferencesWorkspace } from "./walkReferences";

export const getSymbolContext = (
  workspace: ReferencesWorkspace,
  uri: string,
  pos: number,
): { flowPath: readonly string[]; reference?: Reference } => {
  let context: { flowPath: readonly string[]; reference?: Reference } = { flowPath: [] };
  walkReferences(workspace, uri, (r, flowPath) => {
    if (!context.reference && r.from >= pos) {
      context = { flowPath, reference: r.value!.type };
    }
  });
  return context;
};
