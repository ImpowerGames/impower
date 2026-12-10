import { ApplyEditorEditMessage } from "@impower/spark-editor-protocol/src/protocols/editor/ApplyEditorEditMessage";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import type { ApplyDefinitionEditParams } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import { awaitEditorEdit } from "./applyEditorEdit";

export const applyDefinitionEdit = (
  { label, textDocument, edits }: ApplyDefinitionEditParams,
  target: EventTarget = window,
): Promise<{ applied: boolean; version?: number }> => {
  const { uri, version } = textDocument;
  const request = ApplyEditorEditMessage.type.request({
    label,
    edit: { documentChanges: [{ textDocument: { uri, version }, edits }] },
    versions: { [uri]: version },
  });
  return new Promise((resolve) => {
    awaitEditorEdit(
      request,
      uri,
      (result) =>
        resolve(result?.applied.includes(uri) ? { applied: true, version: result.versions?.[uri] } : { applied: false }),
      target,
    );
    sendProtocolMessage(request, target);
  });
};
