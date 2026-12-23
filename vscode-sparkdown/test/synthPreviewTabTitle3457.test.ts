import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", async () => {
  const { fakeVscode } = await import("./fakeVscode");
  const vscode = fakeVscode();
  const disposable = () => ({ dispose: () => {} });
  return {
    ...vscode,
    ViewColumn: { Two: 2 },
    Uri: {
      parse: (uri: string) => ({ toString: () => uri }),
      joinPath: (base: { path: string }, ...parts: string[]) => {
        const path = [base.path, ...parts].join("/");
        return { path, toString: () => `file://${path}` };
      },
    },
    debug: { activeDebugSession: undefined, onDidChangeActiveDebugSession: disposable },
    window: {
      ...vscode.window,
      activeTextEditor: undefined,
      showErrorMessage: () => Promise.resolve(undefined),
      onDidChangeTextEditorVisibleRanges: disposable,
      registerWebviewPanelSerializer: disposable,
    },
    workspace: {
      ...vscode.workspace,
      onDidChangeConfiguration: disposable,
      getConfiguration: () => ({ get: () => undefined, inspect: () => undefined }),
    },
  };
});
vi.mock("../src/utils/getWorkspaceFiles", () => ({
  getWorkspaceFiles: async () => [],
}));
vi.mock("../src/utils/getWorkspaceFileWatchers", () => ({
  getWorkspaceFileWatchers: () => [],
}));

const open = async (title = "Game Preview") => {
  const { SparkdownPreviewGamePanelManager } =
    await import("../src/managers/SparkdownPreviewGamePanelManager");
  const manager = new SparkdownPreviewGamePanelManager();
  let receive!: (message: unknown) => Promise<void>;
  const panel = {
    title,
    visible: true,
    reveal: () => {},
    webview: {
      cspSource: "csp",
      html: "",
      asWebviewUri: (uri: { toString(): string }) => uri,
      postMessage: () => Promise.resolve(true),
      onDidReceiveMessage: (listener: (message: unknown) => Promise<void>) => {
        receive = listener;
        return { dispose: () => {} };
      },
    },
    onDidDispose: () => ({ dispose: () => {} }),
    onDidChangeViewState: () => ({ dispose: () => {} }),
  };
  const context = {
    extensionUri: "ext",
    storageUri: { path: "/storage/workspace-1" },
    workspaceState: { get: (_: string, fallback?: unknown) => fallback, update: async () => {} },
    globalState: { get: (_: string, fallback?: unknown) => fallback, update: async () => {} },
    subscriptions: [],
  } as any;
  await manager.initializePanel(panel as any, context, undefined);
  return {
    manager,
    panel,
    context,
    showing: (type: string | null) =>
      receive({ jsonrpc: "2.0", method: "preview/showingInspector", params: { type } }),
    reload: () => receive({}),
  };
};

describe("the Game Preview tab title", () => {
  it("reads Synth Preview while the synth inspector shows and Game Preview otherwise", async () => {
    const preview = await open();
    expect(preview.panel.title).toBe("Game Preview");
    await preview.showing("synth");
    expect(preview.panel.title).toBe("Synth Preview");
    await preview.showing(null);
    expect(preview.panel.title).toBe("Game Preview");
    await preview.showing("synth");
    await preview.showing("image");
    expect(preview.panel.title).toBe("Game Preview");
  });

  it("keeps the shown view's title when the panel is re-revealed", async () => {
    const preview = await open();
    await preview.showing("synth");
    await preview.manager.showPanel(preview.context, undefined);
    expect(preview.panel.title).toBe("Synth Preview");
    await preview.showing(null);
    await preview.manager.showPanel(preview.context, undefined);
    expect(preview.panel.title).toBe("Game Preview");
  });

  it("reads Game Preview when the webview reloads and when a panel is restored", async () => {
    const preview = await open();
    await preview.showing("synth");
    await preview.reload();
    expect(preview.panel.title).toBe("Game Preview");
    expect((await open("Synth Preview")).panel.title).toBe("Game Preview");
  });
});
