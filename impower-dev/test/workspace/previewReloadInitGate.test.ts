import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";

const current = vi.hoisted(() => ({ window: undefined as any }));
const channels = vi.hoisted(() => ({
  all: [] as any[],
  pendingInitialize: [] as (() => void)[],
  holdInitialize: false,
}));

vi.mock("../../src/modules/spark-editor/workspace/Workspace", () => ({
  Workspace: {
    fs: {
      writeProjectMetadata: vi.fn(),
      getFiles: async () => ({}),
      getDirectoryUri: async () => "file://a",
      getFileUri: (id: string, filename: string) => `file://${id}/${filename}`,
      getFilename: (uri: string) => uri.split("/").at(-1),
      getRelativePath: (id: string, uri: string) =>
        uri.replace(`file://${id}/`, ""),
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
    sendRequest(type: any) {
      if (type?.method === "initialize" && channels.holdInitialize) {
        return new Promise<any>((resolve) =>
          channels.pendingInitialize.push(() => resolve({})),
        );
      }
      return Promise.resolve({});
    }
    sendResponse() {}
  },
}));

const { default: PreviewGame } = await import(
  "../../src/modules/spark-editor/components/preview-game/PreviewGame"
);
const { Workspace } = await import(
  "../../src/modules/spark-editor/workspace/Workspace"
);
const { default: WorkspaceWindow } = await import(
  "../../src/modules/spark-editor/workspace/WorkspaceWindow"
);
const { default: workspace, savedWorkspaceState } = await import(
  "../../src/modules/spark-editor/workspace/WorkspaceStore"
);
const { WorkspaceConstants } = await import(
  "../../src/modules/spark-editor/workspace/WorkspaceConstants"
);

let host: HTMLDivElement | undefined;
let win: InstanceType<typeof WorkspaceWindow> | undefined;

const notify = () =>
  sendProtocolMessage({
    jsonrpc: "2.0",
    method: "game/didChangeSomething",
    params: {},
  } as any);

const forwarded = (channel: any) =>
  channel.posted
    .filter((m: any) => m.method === "game/didChangeSomething")
    .map((m: any) => m.method);

const tick = () => new Promise((resolve) => setTimeout(resolve, 30));

beforeEach(async () => {
  channels.all.length = 0;
  channels.pendingInitialize.length = 0;
  channels.holdInitialize = false;
  localStorage.clear();
  localStorage.setItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY, "a");
  workspace.current = savedWorkspaceState();
  win = new WorkspaceWindow(Workspace);
  current.window = win;
  host = document.body.appendChild(document.createElement("div"));
  await act(async () => render(h(PreviewGame, {}), host!));
  host.querySelector("iframe")!.dispatchEvent(new Event("load"));
  await vi.waitFor(() => expect(channels.all).toHaveLength(1), {
    timeout: 15000,
  });
  await vi.waitFor(() => expect((win as any)._playerConnected).toBe(true));
});

afterEach(async () => {
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
  }
  win?.dispose();
  current.window = undefined;
});

describe("a reloaded preview player", () => {
  it("receives no notification until it answers Initialize, then receives the held one", async () => {
    channels.holdInitialize = true;
    host!.querySelector("iframe")!.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(channels.pendingInitialize).toHaveLength(1));
    const reloaded = channels.all[1];

    notify();
    await tick();
    expect(forwarded(reloaded)).toEqual([]);

    channels.pendingInitialize[0]!();
    await vi.waitFor(() =>
      expect(forwarded(reloaded)).toEqual(["game/didChangeSomething"]),
    );
  }, 30000);

  it("still forwards notifications at once to a player that has answered Initialize", async () => {
    notify();
    expect(forwarded(channels.all[0])).toEqual(["game/didChangeSomething"]);
  }, 30000);
});
