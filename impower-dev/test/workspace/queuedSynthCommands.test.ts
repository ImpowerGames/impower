import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const current = vi.hoisted(() => ({ window: undefined as any }));
const channels = vi.hoisted(() => ({ all: [] as any[] }));

vi.mock("../../src/modules/spark-editor/workspace/Workspace", () => ({
  Workspace: {
    fs: {
      writeProjectMetadata: vi.fn(),
      getFiles: async () => ({}),
      getDirectoryUri: async () => "file://a",
      getFileUri: (id: string, filename: string) => `file://${id}/${filename}`,
      getFilename: (uri: string) => uri.split("/").at(-1),
      getRelativePath: (id: string, uri: string) => uri.replace(`file://${id}/`, ""),
    },
    configuration: { settings: {} },
    get window() {
      return current.window;
    },
  },
}));

vi.mock("@impower/jsonrpc/src/browser/classes/IFrameMessageConnection", () => ({
  IFrameMessageConnection: class {},
}));

vi.mock("@impower/jsonrpc/src/browser/classes/Port1MessageConnection", () => ({
  Port1MessageConnection: class {
    posted: any[] = [];
    constructor() {
      channels.all.push(this);
    }
    async connect() {}
    addEventListener() {}
    removeEventListener() {}
    postMessage(message: any) {
      this.posted.push(message);
    }
    async sendRequest() {
      return {};
    }
    sendResponse() {}
  },
}));

const { default: PreviewGame } = await import("../../src/modules/spark-editor/components/preview-game/PreviewGame");
const { Workspace } = await import("../../src/modules/spark-editor/workspace/Workspace");
const { default: WorkspaceWindow } = await import("../../src/modules/spark-editor/workspace/WorkspaceWindow");
const { default: workspace, requestSynthPreview, savedWorkspaceState } = await import(
  "../../src/modules/spark-editor/workspace/WorkspaceStore"
);
const { WorkspaceConstants } = await import("../../src/modules/spark-editor/workspace/WorkspaceConstants");

let host: HTMLDivElement | undefined;
let win: InstanceType<typeof WorkspaceWindow> | undefined;

afterEach(async () => {
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
  }
  win?.dispose();
  current.window = undefined;
  workspace.requestedSynthPreviews.value = [];
});

it("delivers every Edit Synth made while the preview starts, in order", async () => {
  channels.all.length = 0;
  localStorage.clear();
  localStorage.setItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY, "a");
  workspace.current = savedWorkspaceState();
  win = new WorkspaceWindow(Workspace);
  current.window = win;
  const first = { uri: "file://a/one.sd", line: 1, sourceVersion: 1 };
  const second = { uri: "file://a/two.sd", line: 4, sourceVersion: 3 };
  requestSynthPreview(first);
  requestSynthPreview(second);
  host = document.body.appendChild(document.createElement("div"));
  await act(async () => render(h(PreviewGame, {}), host!));
  host.querySelector("iframe")!.dispatchEvent(new Event("load"));
  await vi.waitFor(() => expect(channels.all).toHaveLength(1), { timeout: 15000 });
  const edits = () => channels.all[0].posted.filter((m: any) => m.method === "preview/editSynth").map((m: any) => m.params);
  await vi.waitFor(() => expect(edits()).toHaveLength(2), { timeout: 15000 });
  expect(edits()).toEqual([first, second]);
  expect(workspace.requestedSynthPreviews.value).toEqual([]);
}, 30000);
