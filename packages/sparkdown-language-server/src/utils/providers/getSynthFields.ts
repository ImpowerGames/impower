import type { SynthFieldsResult } from "@impower/spark-editor-protocol/src/protocols/textDocument/SynthFieldsMessage";
import { synthNumberFields } from "@impower/sparkdown/src/compiler/utils/synthFieldSources";
import type { SparkdownLanguageServerWorkspace } from "../../classes/SparkdownLanguageServerWorkspace";

export const getSynthFields = async (
  workspace: Pick<SparkdownLanguageServerWorkspace, "currentProgram" | "getMainScriptUri" | "document" | "tree" | "compilerConfig">,
  uri: string,
): Promise<SynthFieldsResult> => {
  const program = await workspace.currentProgram(workspace.getMainScriptUri(uri) ?? uri);
  const document = workspace.document(uri);
  const tree = workspace.tree(uri);
  if (!document || !tree) return null;
  const schema = workspace.compilerConfig?.definitions?.schemas?.["synth"]?.["$schema"];
  return { version: document.version, fields: synthNumberFields(document, tree, program, schema) };
};
