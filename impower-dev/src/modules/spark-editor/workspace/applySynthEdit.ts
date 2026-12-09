import { ApplyEditorEditMessage } from "@impower/spark-editor-protocol/src/protocols/editor/ApplyEditorEditMessage";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import type { ApplySynthEditParams } from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";
import { awaitEditorEdit } from "./applyEditorEdit";

export const applySynthEdit = (
  { label, textDocument, edits }: ApplySynthEditParams,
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
