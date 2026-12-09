import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";

const f = vi.hoisted(() => ({
  window: undefined as any, snapshot: undefined as any,
  files: {} as Record<string, unknown>, wire: [] as any[],
  release: undefined as (() => void) | undefined,
}));

vi.mock("../../src/modules/spark-editor/workspace/Workspace", () => ({
  Workspace: {
    fs: {
      writeProjectMetadata: vi.fn(), getFiles: async () => f.files,
      getDirectoryUri: async () => "file://a", getFileUri: (id: string, file: string) => "file://" + id + "/" + file,
      getFilename: (uri: string) => uri.split("/").at(-1),
      getRelativePath: (id: string, uri: string) => uri.replace("file://" + id + "/", ""),
    },
    configuration: { settings: {} },
    get window() { return f.window; },
  },
}));
vi.mock("@impower/jsonrpc/src/browser/classes/IFrameMessageConnection", () => ({ IFrameMessageConnection: class {} }));
vi.mock("@impower/jsonrpc/src/browser/classes/Port1MessageConnection", () => ({
  Port1MessageConnection: class {
    async connect() {}
    addEventListener() {}
    removeEventListener() {}
    sendResponse() {}
    postMessage(message: any) { f.wire.push(structuredClone(message)); }
    async sendRequest(type: {method: string}, params: any) {
      if (type.method === "initialize") {
        f.snapshot = structuredClone(params.initializationOptions.files);
        await new Promise<void>(resolve => { f.release = resolve; });
      }
      return {};
    }
  },
}));

it("sends buffered document changes before an Edit Synth relying on their revision", async () => {
  const { default: PreviewGame } = await import("../../src/modules/spark-editor/components/preview-game/PreviewGame");
  const { Workspace } = await import("../../src/modules/spark-editor/workspace/Workspace");
  const { default: WorkspaceWindow } = await import("../../src/modules/spark-editor/workspace/WorkspaceWindow");
  const { default: store, savedWorkspaceState, requestDefinitionPreview } = await import("../../src/modules/spark-editor/workspace/WorkspaceStore");
  const { WorkspaceConstants } = await import("../../src/modules/spark-editor/workspace/WorkspaceConstants");
  localStorage.clear();
  localStorage.setItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY, "a");
  store.current = savedWorkspaceState();
  f.window = new WorkspaceWindow(Workspace);
  const uri = "file://a/voices.sd";
  f.files[uri] = { uri, version: 1, text: "define flute as synth with\n  pitch = { frequency = 320 }\nend\n" };
  const host = document.body.appendChild(document.createElement("div"));
  try {
    await act(async () => render(h(PreviewGame, {}), host));
    host.querySelector("iframe")!.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(f.release).toBeDefined(), { timeout: 12000 });
    expect(f.snapshot[0].version).toBe(1);
    const point = { type: "synth", uri, line: 1, sourceVersion: 1 };
    await act(async () => { requestDefinitionPreview(point); });
    const at = { line: 3, character: 0 };
    sendProtocolMessage(DidChangeTextDocumentMessage.type.notification({
      textDocument: { uri, version: 2 }, contentChanges: [{ range: { start: at, end: at }, text: "\n" }],
    }));
    expect(store.requestedDefinitionPreviews.peek()[0]?.point.sourceVersion).toBe(2);
    f.release!();
    await vi.waitFor(() => expect(f.wire.some(m => m.method === "textDocument/didChange")).toBe(true));
    const delivery = f.wire.filter(m => ["textDocument/didChange", "preview/editDefinition"].includes(m.method))
      .map(m => [m.method, m.params.textDocument?.version ?? m.params.sourceVersion]);
    expect(delivery).toEqual([["textDocument/didChange", 2], ["preview/editDefinition", 2]]);
  } finally {
    f.release?.();
    await act(async () => render(null, host));
    host.remove();
    f.window.dispose();
    store.requestedDefinitionPreviews.value = [];
  }
}, 30000);
