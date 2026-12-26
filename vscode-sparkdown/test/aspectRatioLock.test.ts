import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ startingMode: "visualNovel" }));

vi.mock("vscode", async () => {
  const { fakeVscode } = await import("./fakeVscode");
  const vscode = fakeVscode();
  return {
    ...vscode,
    ViewColumn: { Two: 2 },
    Uri: {
      parse: (uri: string) => ({ toString: () => uri }),
      joinPath: (base: unknown, ...parts: string[]) => ({ base, parts }),
    },
    window: {
      ...vscode.window,
      showErrorMessage: () => Promise.resolve(undefined),
    },
    workspace: {
      ...vscode.workspace,
      getConfiguration: () => ({
        get: (key: string) =>
          key === "previewStartingMode" ? state.startingMode : undefined,
      }),
    },
  };
});
vi.mock("../src/utils/getWorkspaceFiles", () => ({
  getWorkspaceFiles: async () => [],
}));
vi.mock("../src/utils/getWorkspaceFileWatchers", () => ({
  getWorkspaceFileWatchers: () => [],
}));

const KEY = "sparkdown.gamePreview.aspectRatioLock";
const CONNECTED = {
  jsonrpc: "2.0",
  method: "preview/connected",
  params: { type: "game" },
};

let stored: Map<string, unknown>;

beforeAll(async () => {
  await import("../src/managers/SparkdownPreviewGamePanelManager");
}, 300_000);

beforeEach(async () => {
  state.startingMode = "visualNovel";
  stored = new Map();
  await activate(stored);
});

const activate = async (values: Map<string, unknown>) => {
  const { SparkdownAspectRatioLockManager } =
    await import("../src/managers/SparkdownAspectRatioLockManager");
  SparkdownAspectRatioLockManager.instance.activate({
    workspaceState: {
      get: (key: string) => values.get(key),
      update: async (key: string, value: unknown) => {
        if (value === undefined) {
          values.delete(key);
        } else {
          values.set(key, value);
        }
      },
    },
  } as any);
};

const open = async (canvasHeight?: number) => {
  const { SparkdownPreviewGamePanelManager } =
    await import("../src/managers/SparkdownPreviewGamePanelManager");
  const manager = new SparkdownPreviewGamePanelManager();
  const resizes: unknown[] = [];
  let receive!: (message: unknown) => Promise<void>;
  const disposable = () => ({ dispose: () => {} });
  const panel = {
    webview: {
      cspSource: "csp",
      html: "",
      asWebviewUri: (uri: { toString(): string }) => uri,
      postMessage: (message: any) => {
        if (message?.method === "game/resize") {
          resizes.push(message.params);
        }
        if (message?.id != null && message.method) {
          queueMicrotask(() =>
            receive({
              jsonrpc: "2.0",
              method: message.method,
              id: message.id,
              result: {},
            }),
          );
        }
        return Promise.resolve(true);
      },
      onDidReceiveMessage: (listener: typeof receive) => {
        receive = listener;
        return disposable();
      },
    },
    onDidDispose: disposable,
    onDidChangeViewState: disposable,
  };
  const context = {
    extensionUri: "ext",
    globalState: {
      get: (_key: string, fallback?: unknown) => fallback,
      update: async () => {},
    },
  };
  await manager.initializePanel(
    panel as any,
    context as any,
    undefined,
    canvasHeight,
  );
  await receive(CONNECTED);
  expect(manager.connected).toBe(true);
  return {
    manager,
    resizes,
    choose: (aspectRatio: string | null) =>
      receive({
        jsonrpc: "2.0",
        method: "game/aspectRatioLocked",
        params: { aspectRatio },
      }),
  };
};

describe("the Game Preview's remembered aspect ratio lock", () => {
  it("is stored for the workspace and sent to the next preview", async () => {
    const first = await open();
    expect(first.resizes).toEqual([]);
    await first.choose("16:9");
    expect(stored.get(KEY)).toBe("16:9");
    expect(first.resizes).toEqual([]);
    expect((await open()).resizes).toEqual([{ aspectRatio: "16:9" }]);
  });

  it("stays in its own workspace", async () => {
    await (await open()).choose("9:16");
    await activate(new Map());
    expect((await open()).resizes).toEqual([]);
    await activate(stored);
    expect((await open()).resizes).toEqual([{ aspectRatio: "9:16" }]);
  });

  it("takes the place of a restored panel's dragged height", async () => {
    stored.set(KEY, "3:4");
    expect((await open(240)).resizes).toEqual([{ aspectRatio: "3:4" }]);
  });

  it("is cleared by Auto or a drag, and a restored panel then gets its height", async () => {
    stored.set(KEY, "3:4");
    await (await open()).choose(null);
    expect(stored.has(KEY)).toBe(false);
    expect((await open()).resizes).toEqual([]);
    expect((await open(240)).resizes).toEqual([{ height: 240 }]);
  });

  it("is ignored when the stored value is not a ratio the player takes", async () => {
    stored.set(KEY, "21:9");
    expect((await open()).resizes).toEqual([]);
  });

  it("is held off in Interactive Fiction and applied again in Visual Novel", async () => {
    stored.set(KEY, "16:9");
    state.startingMode = "interactiveFiction";
    const preview = await open(240);
    expect(preview.resizes).toEqual([{ aspectRatio: "auto" }]);
    expect(stored.get(KEY)).toBe("16:9");
    state.startingMode = "visualNovel";
    preview.manager.notifyConfiguredWorkspace();
    expect(preview.resizes.at(-1)).toEqual({ aspectRatio: "16:9" });
    state.startingMode = "interactiveFiction";
    preview.manager.notifyConfiguredWorkspace();
    expect(preview.resizes.at(-1)).toEqual({ aspectRatio: "auto" });
  });

  it("leaves an unlocked preview's shape alone when the settings change", async () => {
    const preview = await open();
    state.startingMode = "interactiveFiction";
    preview.manager.notifyConfiguredWorkspace();
    state.startingMode = "visualNovel";
    preview.manager.notifyConfiguredWorkspace();
    expect(preview.resizes).toEqual([]);
  });
});
