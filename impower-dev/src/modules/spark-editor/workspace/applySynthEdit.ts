import { ApplyEditorEditMessage } from "@impower/spark-editor-protocol/src/protocols/editor/ApplyEditorEditMessage";
import {
  onProtocolMessage,
  sendProtocolMessage,
} from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import type { ApplySynthEditParams } from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";

const EDITOR_TIMEOUT = 3000;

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
    const finish = (result: { applied: boolean; version?: number }) => {
      clearTimeout(timer);
      stop();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ applied: false }), EDITOR_TIMEOUT);
    const stop = onProtocolMessage(
      {
        is: (m: unknown): m is ApplyEditorEditMessage.Response =>
          ApplyEditorEditMessage.type.isResponse(m, request.id),
      },
      (message) => {
        const result = "result" in message ? message.result : undefined;
        if (result?.applied.includes(uri)) {
          finish({ applied: true, version: result.versions?.[uri] });
        } else if (result?.refused?.includes(uri)) {
          finish({ applied: false });
        }
      },
      target,
    );
    sendProtocolMessage(request, target);
  });
};
