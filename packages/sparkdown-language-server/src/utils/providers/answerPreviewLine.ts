import type {
  PreviewLineParams,
  PreviewLineResult,
} from "@impower/spark-editor-protocol/src/protocols/textDocument/PreviewLineMessage";
import type { SparkdownDocument } from "@impower/sparkdown/src/compiler/classes/SparkdownDocument";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { defineDeclarationAt } from "@impower/sparkdown/src/compiler/utils/definitionDeclarationAt";
import { asSynthDeclaration, SYNTH_TYPE } from "@impower/sparkdown/src/compiler/utils/synthDeclarationAt";
import type { Tree } from "@lezer/common";
import { getPreviewLine } from "./getPreviewLine";

export interface PreviewLineSource {
  document(uri: string): SparkdownDocument | undefined;
  documentVersion?(uri: string): number | undefined;
  tree(uri: string): Tree | undefined;
  currentProgram?(uri: string): Promise<SparkProgram | undefined>;
}

export const answerPreviewLine = async (
  source: PreviewLineSource,
  params: PreviewLineParams,
): Promise<PreviewLineResult> => {
  const uri = params.textDocument.uri;
  const document = source.document(uri);
  const tree = source.tree(uri);
  if (!document || !tree) {
    return null;
  }
  const selection = defineDeclarationAt(document, tree, params.line);
  let synth = asSynthDeclaration(selection);
  if (!synth && selection?.kind === SYNTH_TYPE && source.currentProgram) {
    const version = document.version;
    const program = await source.currentProgram(uri);
    if (source.document(uri) !== document || document.version !== version) return null;
    if (program?.scripts[uri] === version && Object.entries(program.scripts).every(
      ([script, version]) => (source.documentVersion?.(script) ?? source.document(script)?.version) === version,
    )) {
      synth = asSynthDeclaration(selection, program);
    }
  }
  return getPreviewLine(document, tree, params.line, synth);
};
