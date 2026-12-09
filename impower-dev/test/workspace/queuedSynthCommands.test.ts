import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { advanceQueuedDefinitionPoints } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";

const fixture = vi.hoisted(() => ({
  window: undefined as any,
  files: {} as Record<string, any>,
  posted: [] as any[],
  initialized: undefined as any,
  holdInitialize: false,
  release: undefined as (() => void) | undefined,
}));

vi.mock("../../src/modules/spark-editor/workspace/Workspace", () => ({
  Workspace: {
    fs: {
      writeProjectMetadata: vi.fn(),
      getFiles: async () => fixture.files,
      getDirectoryUri: async () => "file://a",
      getFileUri: (id: string, filename: string) => `file://${id}/${filename}`,
      getFilename: (uri: string) => uri.split("/").at(-1),
      getRelativePath: (id: string, uri: string) => uri.replace(`file://${id}/`, ""),
    },
    configuration: { settings: {} },
    get window() {
      return fixture.window;
    },
  },
}));

vi.mock("@impower/jsonrpc/src/browser/classes/IFrameMessageConnection", () => ({
  IFrameMessageConnection: class {},
}));

vi.mock("@impower/jsonrpc/src/browser/classes/Port1MessageConnection", () => ({
  Port1MessageConnection: class {
    async connect() {}
    addEventListener() {}
    removeEventListener() {}
    sendResponse() {}
    postMessage(message: any) {
      fixture.posted.push(message);
    }
    async sendRequest(type: { method: string }, params: any) {
      if (type.method === "initialize") {
        fixture.initialized = structuredClone(params.initializationOptions.files);
        if (fixture.holdInitialize) await new Promise<void>((resolve) => { fixture.release = resolve; });
      }
      return {};
    }
  },
}));

const { default: PreviewGame } = await import("../../src/modules/spark-editor/components/preview-game/PreviewGame");
const { Workspace } = await import("../../src/modules/spark-editor/workspace/Workspace");
const { default: WorkspaceWindow } = await import("../../src/modules/spark-editor/workspace/WorkspaceWindow");
const { default: workspace, requestDefinitionPreview, savedWorkspaceState } = await import(
  "../../src/modules/spark-editor/workspace/WorkspaceStore"
);
const { WorkspaceConstants } = await import("../../src/modules/spark-editor/workspace/WorkspaceConstants");

const voices = "file://a/voices.sd";
const child = "file://a/child.sd";
const bell = { type: "synth", uri: voices, line: 1, sourceVersion: 1 };
const flute = { type: "synth", uri: child, line: 1, sourceVersion: 1 };

let host: HTMLDivElement | undefined;
let win: InstanceType<typeof WorkspaceWindow> | undefined;

const mount = async () => {
  host = document.body.appendChild(document.createElement("div"));
  await act(async () => render(h(PreviewGame, {}), host!));
};
const load = async () => {
  host!.querySelector("iframe")!.dispatchEvent(new Event("load"));
  await vi.waitFor(() => expect(fixture.initialized).toBeDefined(), { timeout: 15000 });
};
const edits = () => fixture.posted.filter((m) => m.method === "preview/editDefinition").map((m) => m.params);
const change = (range: { start: { line: number; character: number }; end: { line: number; character: number } }, text: string) =>
  DidChangeTextDocumentMessage.type.notification({ textDocument: { uri: voices, version: 2 }, contentChanges: [{ range, text }] });

beforeEach(() => {
  fixture.files = {
    [voices]: { uri: voices, text: "define bell as synth with\n  pitch = { frequency = 320 }\nend\nscene start\n  A\nend\n", version: 1 },
    [child]: { uri: child, text: "define flute as bell with\n  volume = 0.75\nend\n", version: 1 },
  };
  fixture.posted = [];
  fixture.initialized = undefined;
  fixture.holdInitialize = false;
  fixture.release = undefined;
  localStorage.clear();
  localStorage.setItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY, "a");
  workspace.current = savedWorkspaceState();
  win = new WorkspaceWindow(Workspace);
  fixture.window = win;
});

afterEach(async () => {
  fixture.release?.();
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
    host = undefined;
  }
  win?.dispose();
  fixture.window = undefined;
  workspace.requestedDefinitionPreviews.value = [];
});

it("delivers every Edit Synth made before the preview mounts, in order", async () => {
  requestDefinitionPreview(bell);
  requestDefinitionPreview(flute);
  await mount();
  await load();
  await vi.waitFor(() => expect(edits()).toHaveLength(2), { timeout: 15000 });
  expect(edits()).toEqual([bell, flute]);
  expect(workspace.requestedDefinitionPreviews.value).toEqual([]);
}, 30000);

it("delivers every Edit Synth made while the preview initializes, in order", async () => {
  fixture.holdInitialize = true;
  await mount();
  await load();
  await act(async () => {
    requestDefinitionPreview(bell);
    requestDefinitionPreview(flute);
  });
  expect(edits()).toEqual([]);
  fixture.release!();
  await vi.waitFor(() => expect(edits()).toHaveLength(2), { timeout: 15000 });
  expect(edits()).toEqual([bell, flute]);
}, 30000);

it("delivers a parent edit made while the preview initializes after an Edit Synth", async () => {
  fixture.holdInitialize = true;
  await mount();
  await load();
  await act(async () => {
    requestDefinitionPreview(flute);
  });
  const edited = change({ start: { line: 1, character: 24 }, end: { line: 1, character: 27 } }, "690");
  sendProtocolMessage(edited);
  fixture.release!();
  await vi.waitFor(() => expect(edits()).toEqual([flute]), { timeout: 15000 });
  expect(fixture.initialized.find((file: any) => file.uri === voices).version).toBe(1);
  await vi.waitFor(() =>
    expect(fixture.posted.filter((m) => m.method === edited.method).map((m) => m.params)).toContainEqual(edited.params),
  );
}, 30000);

it("advances a queued Edit Synth through an edit below its declaration before the preview starts", async () => {
  await mount();
  await act(async () => {
    requestDefinitionPreview(bell);
  });
  fixture.files[voices] = { ...fixture.files[voices], version: 2, text: fixture.files[voices].text.replace("  A\n", "  B\n") };
  sendProtocolMessage(change({ start: { line: 4, character: 2 }, end: { line: 4, character: 3 } }, "B"));
  await load();
  await vi.waitFor(() => expect(edits()).toHaveLength(1), { timeout: 15000 });
  expect(fixture.initialized.find((file: any) => file.uri === voices).version).toBe(2);
  expect(edits()).toEqual([{ ...bell, sourceVersion: 2 }]);
}, 30000);

it.each([
  ["below every queued declaration", [{ range: { start: { line: 9, character: 0 }, end: { line: 9, character: 0 } }, text: "edit" }]],
  ["through the second declaration", [{ range: { start: { line: 4, character: 2 }, end: { line: 4, character: 8 } }, text: "edit" }]],
  ["as a whole", [{ text: "define replaced as synth with\nend\n" }]],
])("advances its queued commands by the shared rule for an edit %s, through the store's own listener", (_name, contentChanges) => {
  const queued = [
    { type: "synth", uri: voices, line: 1, sourceVersion: 1 },
    { type: "synth", uri: child, line: 0, sourceVersion: 1 },
    { type: "synth", uri: voices, line: 4, sourceVersion: 1 },
  ];
  for (const point of queued) requestDefinitionPreview(point);
  const before = workspace.requestedDefinitionPreviews.peek();
  const params = { textDocument: { uri: voices, version: 2 }, contentChanges };
  sendProtocolMessage(DidChangeTextDocumentMessage.type.notification(params));
  expect(workspace.requestedDefinitionPreviews.value).toEqual(advanceQueuedDefinitionPoints(before, params.textDocument, params.contentChanges));
  expect(workspace.requestedDefinitionPreviews.value.map(({ point }) => point)).not.toEqual(queued);
});
