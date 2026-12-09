import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { DidChangeWatchedFilesMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidChangeWatchedFilesMessage";
import { DidRenameFilesMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidRenameFilesMessage";
import { DidCloseTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidCloseTextDocumentMessage";
import { DidOpenTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidOpenTextDocumentMessage";
import { FileChangeType } from "@impower/spark-editor-protocol/src/enums/FileChangeType";

const f = vi.hoisted(() => ({
  win: undefined as any, files: {} as Record<string, any>, next: 0,
  replies: [] as Array<() => void>, wire: [] as Array<{ connection: number; method: string; params: any }>,
}));
vi.mock("../../src/modules/spark-editor/workspace/Workspace", () => ({
  Workspace: { fs: { writeProjectMetadata: vi.fn(), getFiles: async () => f.files,
    getDirectoryUri: async () => "file://a", getFileUri: (id: string, name: string) => `file://${id}/${name}`,
    getFilename: (uri: string) => uri.split("/").at(-1), getRelativePath: (id: string, uri: string) => uri.replace(`file://${id}/`, ""),
  }, configuration: { settings: {} }, get window() { return f.win; } },
}));
vi.mock("@impower/jsonrpc/src/browser/classes/IFrameMessageConnection", () => ({ IFrameMessageConnection: class {} }));
vi.mock("@impower/jsonrpc/src/browser/classes/Port1MessageConnection", () => ({
  Port1MessageConnection: class {
    id = f.next++;
    async connect() {}
    addEventListener() {}
    removeEventListener() {}
    sendResponse() {}
    postMessage(message: any) { f.wire.push({ connection: this.id, ...structuredClone(message) }); }
    async sendRequest(type: {method: string}) {
      if (type.method === "initialize") await new Promise<void>(r => { f.replies[this.id] = r; });
      return {};
    }
  },
}));

const uri = "file://a/voices.sd";
const point = { type: "synth", uri, line: 1, sourceVersion: 1 };
const edits = () => f.wire.filter(m => m.method === "preview/editDefinition").map(m => [m.connection, m.params]);
async function setup() {
  const { default: PreviewGame } = await import("../../src/modules/spark-editor/components/preview-game/PreviewGame");
  const { Workspace } = await import("../../src/modules/spark-editor/workspace/Workspace");
  const { default: WorkspaceWindow } = await import("../../src/modules/spark-editor/workspace/WorkspaceWindow");
  const { default: store, savedWorkspaceState, requestDefinitionPreview, takeRequestedDefinitionPreviews } = await import("../../src/modules/spark-editor/workspace/WorkspaceStore");
  const { WorkspaceConstants } = await import("../../src/modules/spark-editor/workspace/WorkspaceConstants");
  localStorage.clear();
  localStorage.setItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY, "a");
  store.current = savedWorkspaceState();
  f.win = new WorkspaceWindow(Workspace);
  f.files[uri] = { uri, text: "define bell as synth with\n  volume = 0.5\nend\n", version: 1 };
  f.next = 0; f.replies.length = 0; f.wire.length = 0;
  const host = document.body.appendChild(document.createElement("div"));
  const mount = async (id: number) => {
    await act(async () => render(h(PreviewGame, {}), host));
    host.querySelector("iframe")!.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(f.replies[id]).toBeDefined(), { timeout: 12000 });
  };
  const unmount = () => act(async () => render(null, host));
  return { store, requestDefinitionPreview, takeRequestedDefinitionPreviews, mount, unmount, cleanup: async () => {
    f.replies.forEach(reply => reply());
    await unmount();
    host.remove(); f.win.dispose(); store.requestedDefinitionPreviews.value = [];
  } };
}

it("delivers the new mount's command to that mount when the first initialize reply arrives late", async () => {
  const s = await setup();
  try {
    await s.mount(0); await s.unmount(); await s.mount(1);
    await act(async () => s.requestDefinitionPreview(point));
    f.replies[0]!();
    await new Promise(resolve => setTimeout(resolve, 15));
    f.replies[1]!();
    await vi.waitFor(() => expect(edits().length).toBe(1));
    expect(edits()).toEqual([[1, point]]);
  } finally { await s.cleanup(); }
}, 30000);

it("forgets only the deleted script when its URI is reused before the preview's first initialization", async () => {
  const s = await setup();
  const kept = { type: "synth", uri: "file://a/other.sd", line: 0, sourceVersion: 1 };
  try {
    s.requestDefinitionPreview(point);
    s.requestDefinitionPreview(kept);
    sendProtocolMessage(DidChangeWatchedFilesMessage.type.notification({ changes: [{ uri, type: FileChangeType.Deleted }] }));
    f.files[uri] = { uri, text: "define oboe as synth with\n  volume = 1\nend\n", version: 1 };
    sendProtocolMessage(DidChangeWatchedFilesMessage.type.notification({ changes: [{ uri, type: FileChangeType.Created }] }));
    const oboe = { type: "synth", uri, line: 0, sourceVersion: 1 };
    s.requestDefinitionPreview(oboe);
    await s.mount(0);
    f.replies[0]!();
    await vi.waitFor(() => expect(edits().length).toBeGreaterThan(1));
    expect(edits()).toEqual([[0, kept], [0, oboe]]);
  } finally { await s.cleanup(); }
}, 30000);

it("keeps a queued point through a save of its open script and drops it once the script is closed or replaced while closed", async () => {
  const s = await setup();
  const voices = "file://a/voices.sd";
  const kept = { type: "synth", uri: "file://a/other.sd", line: 0, sourceVersion: 1 };
  const queued = { type: "synth", uri: voices, line: 1, sourceVersion: 1 };
  const changed = () => sendProtocolMessage(DidChangeWatchedFilesMessage.type.notification({ changes: [{ uri: voices, type: FileChangeType.Changed }] }));
  try {
    sendProtocolMessage(DidOpenTextDocumentMessage.type.notification({ textDocument: { uri: voices, text: "", languageId: "sparkdown", version: 1 } }));
    s.requestDefinitionPreview(queued);
    changed();
    expect(s.takeRequestedDefinitionPreviews()).toEqual([queued]);
    s.requestDefinitionPreview(queued);
    s.requestDefinitionPreview(kept);
    sendProtocolMessage(DidCloseTextDocumentMessage.type.notification({ textDocument: { uri: voices } }));
    expect(s.takeRequestedDefinitionPreviews()).toEqual([kept]);
    s.requestDefinitionPreview(queued);
    s.requestDefinitionPreview(kept);
    changed();
    expect(s.takeRequestedDefinitionPreviews()).toEqual([kept]);
  } finally { await s.cleanup(); }
}, 30000);

it("forgets a renamed script's queued command and delivers one made in the renamed script", async () => {
  const s = await setup();
  const renamed = "file://a/renamed.sd";
  const kept = { type: "synth", uri: "file://a/other.sd", line: 0, sourceVersion: 1 };
  try {
    s.requestDefinitionPreview(point);
    s.requestDefinitionPreview(kept);
    sendProtocolMessage(DidRenameFilesMessage.type.notification({ files: [{ oldUri: uri, newUri: renamed }] }));
    const moved = { type: "synth", uri: renamed, line: 1, sourceVersion: 1 };
    s.requestDefinitionPreview(moved);
    await s.mount(0);
    f.replies[0]!();
    await vi.waitFor(() => expect(edits().length).toBeGreaterThan(1));
    expect(edits()).toEqual([[0, kept], [0, moved]]);
  } finally { await s.cleanup(); }
}, 30000);
