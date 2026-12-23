import { expect, it } from "vitest";
import { ScriptEditorController } from "@impower/sparkdown-document-views/src/modules/script-editor/ScriptEditorController";
import { ALL_OFF_APPEARANCE } from "@impower/sparkdown-document-views/test/fixtures/scriptAppearance";
import { LoadEditorMessage } from "@impower/spark-editor-protocol/src/protocols/editor/LoadEditorMessage";
import { MessageProtocol, sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { DidChangeWatchedFilesMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidChangeWatchedFilesMessage";

const storage = new Map<string, string>();
if (!globalThis.localStorage) {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value),
  } });
}
const { requestDefinitionPreview, takeRequestedDefinitionPreviews } = await import("../../src/modules/spark-editor/workspace/WorkspaceStore");

Range.prototype.getClientRects ??= () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

it("drops a queued point once the script editor switches away from its script or is disposed, and keeps it through a save while open", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const announced: string[] = [];
  const hear = (event: Event) => {
    const message = (event as CustomEvent).detail;
    if (/^textDocument\/did(Open|Close)$/.test(message?.method ?? "")) announced.push(`${message.method} ${message.params.textDocument.uri}`);
  };
  window.addEventListener(MessageProtocol.event, hear);
  const worker = Object.assign(new EventTarget(), { postMessage: () => {} });
  const ref = () => host.appendChild(document.createElement("div"));
  const editor = new ScriptEditorController(host, { editor: ref(), main: ref(), loading: ref(), placeholder: ref() }, {
    appearance: ALL_OFF_APPEARANCE, languageServerWorker: worker as never, languageServerConnection: { onRequest: () => ({ dispose() {} }) } as never,
  });
  const load = (uri: string) => Reflect.get(editor, "handleLoadEditor").call(editor, { ...LoadEditorMessage.type.request({
    textDocument: { uri, version: 1, languageId: "sparkdown", text: "define bell as synth\n" },
    languageServerInitializeParams: {} as never, languageServerInitializeResult: { capabilities: {} } as never,
  }), id: "queued-synth" });
  const changed = (uri: string) => sendProtocolMessage(DidChangeWatchedFilesMessage.type.notification({ changes: [{ type: 2, uri }] }));
  const a = { type: "synth", uri: "file:///project/voices.sd", sourceVersion: 1, line: 0 };
  const b = { ...a, uri: "file:///project/songs.sd" };
  let disposed = false;
  try {
    editor.setup();
    await load(a.uri);
    requestDefinitionPreview(a);
    changed(a.uri);
    expect(takeRequestedDefinitionPreviews()).toEqual([a]);
    requestDefinitionPreview(a);
    await load(b.uri);
    changed(a.uri);
    expect(takeRequestedDefinitionPreviews()).toEqual([]);
    requestDefinitionPreview(b);
    editor.dispose();
    disposed = true;
    changed(b.uri);
    expect(takeRequestedDefinitionPreviews()).toEqual([]);
    expect(announced).toEqual([
      `textDocument/didOpen ${a.uri}`, `textDocument/didClose ${a.uri}`,
      `textDocument/didOpen ${b.uri}`, `textDocument/didClose ${b.uri}`,
    ]);
  } finally {
    if (!disposed) editor.dispose();
    window.removeEventListener(MessageProtocol.event, hear);
    host.remove();
  }
}, 20000);
