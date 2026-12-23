import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FakeVscode } from "./fakeVscode";

const state = vi.hoisted(() => ({
  vscode: null as unknown as FakeVscode,
  activeDebugSession: undefined as { type: string } | undefined,
  finishStart: undefined as ((started: boolean) => void) | undefined,
}));

vi.mock("vscode", async () => {
  const { fakeVscode } = await import("./fakeVscode");
  state.vscode = fakeVscode();
  const disposable = { dispose() {} };
  return {
    ...state.vscode,
    ViewColumn: { Two: 2 },
    Uri: {
      parse: (uri: string) => ({ toString: () => uri }),
      joinPath: (base: { path: string }, ...parts: string[]) => {
        const path = [base.path, ...parts].join("/");
        return { path, toString: () => `file://${path}` };
      },
    },
    commands: {
      ...state.vscode.commands,
      registerCommand: () => disposable,
      executeCommand: (command: string, ...args: unknown[]) => {
        state.vscode.commands.executed.push({ command, args });
        return command === "sparkdown.debugGame"
          ? new Promise<boolean>((resolve) => {
              state.finishStart = resolve;
            })
          : Promise.resolve(undefined);
      },
    },
    debug: {
      get activeDebugSession() {
        return state.activeDebugSession;
      },
      onDidTerminateDebugSession: () => disposable,
    },
  };
});
vi.mock("../src/utils/getWorkspaceFiles", () => ({
  getWorkspaceFiles: async () => [],
}));
vi.mock("../src/utils/getWorkspaceFileWatchers", () => ({
  getWorkspaceFileWatchers: () => [],
}));

import { SparkdownPreviewGamePanelManager } from "../src/managers/SparkdownPreviewGamePanelManager";

const memento = () => ({
  get: (_key: string, fallback?: unknown) => fallback,
  update: async () => {},
});

const open = async () => {
  const manager = new SparkdownPreviewGamePanelManager();
  const forwarded: string[] = [];
  manager.connection.connectInput(async (message) => {
    forwarded.push(
      `${message.method} ${(message.params as { message?: string }).message ?? ""}`.trim(),
    );
    return undefined;
  });
  let receive!: (message: unknown) => Promise<void>;
  const panel = {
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
  await manager.initializePanel(
    panel as any,
    {
      extensionUri: "ext",
      storageUri: { path: "/storage/workspace-1" },
      workspaceState: memento(),
      globalState: memento(),
      subscriptions: [],
    } as any,
    undefined,
  );
  state.vscode.commands.executed.length = 0;
  const send = (method: string, params: unknown) =>
    receive({ jsonrpc: "2.0", method, params });
  return {
    manager,
    forwarded,
    send,
    print: (message: string) => send("game/printed", { message }),
    warn: (message: string) =>
      send("game/runtimeError", { message, type: 2, state: "running" }),
    commands: () => state.vscode.commands.executed.map((c) => c.command),
  };
};

beforeEach(() => {
  state.activeDebugSession = undefined;
  state.finishStart = undefined;
});

describe("the Debug Console opened by the script", () => {
  it("is focused by debug.console.open()", async () => {
    const preview = await open();
    await preview.send("game/toggledConsole", { open: true });
    expect(preview.commands()).toEqual(["workbench.debug.action.focusRepl"]);
  });

  it("is left as it is by debug.console.close()", async () => {
    const preview = await open();
    await preview.send("game/toggledConsole", { open: false });
    expect(preview.commands()).toEqual([]);
  });
});

const settled = () => new Promise((resolve) => setImmediate(resolve));

describe("what a story writes while its debug session starts", () => {
  const messages = (preview: Awaited<ReturnType<typeof open>>) =>
    preview.manager
      .takeMessagesBeforeSession()
      .map((m) => (m.params as { message: string }).message);

  it("is kept in order from the run's first beat, before game/started, and later messages go straight to the session", async () => {
    const preview = await open();
    await preview.print("first");
    await preview.send("game/started", {});
    expect(preview.commands()).toContain("sparkdown.debugGame");
    await preview.warn("second");
    expect(preview.forwarded).toEqual(["game/started"]);
    expect(messages(preview)).toEqual(["first", "second"]);
    await preview.print("third");
    expect(preview.forwarded).toEqual(["game/started", "game/printed third"]);
    state.finishStart!(true);
    await settled();
    await preview.print("fourth");
    expect(preview.forwarded.at(-1)).toBe("game/printed fourth");
    expect(messages(preview)).toEqual([]);
  });

  it.each(["game/exited", "the end of the session"])(
    "is kept again after %s, for the session of the next run",
    async (end) => {
      const preview = await open();
      messages(preview);
      if (end === "game/exited") {
        await preview.send(end, { reason: "quit" });
      } else {
        preview.manager.notifyEndedDebugSession();
      }
      await preview.print("next run");
      await preview.send("game/started", {});
      expect(preview.forwarded).not.toContain("game/printed next run");
      expect(messages(preview)).toEqual(["next run"]);
    },
  );

  it("goes straight to a session that launched before the run", async () => {
    state.activeDebugSession = { type: "game" };
    const preview = await open();
    expect(messages(preview)).toEqual([]);
    await preview.print("first");
    await preview.send("game/started", {});
    await preview.print("second");
    expect(preview.forwarded).toEqual([
      "game/printed first",
      "game/started",
      "game/printed second",
    ]);
    expect(preview.commands()).not.toContain("sparkdown.debugGame");
  });

  it("is dropped when the session does not start, and later messages are not kept", async () => {
    const preview = await open();
    await preview.print("first");
    await preview.send("game/started", {});
    state.finishStart!(false);
    await settled();
    await preview.print("second");
    expect(preview.forwarded).toEqual(["game/started", "game/printed second"]);
    expect(messages(preview)).toEqual([]);
  });

  it("does not include a previewed position's warnings", async () => {
    const preview = await open();
    await preview.send("game/runtimeError", {
      message: "previewed",
      type: 2,
      state: "previewing",
    });
    expect(preview.forwarded).toEqual(["game/runtimeError previewed"]);
    expect(messages(preview)).toEqual([]);
  });
});
