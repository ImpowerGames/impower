import { beforeAll, describe, expect, it, vi } from "vitest";
import type { FakeVscode } from "./fakeVscode";

const state = vi.hoisted(() => ({
  vscode: null as unknown as FakeVscode,
  watchers: [] as unknown[],
  debug: { activeDebugSession: undefined as unknown },
}));

vi.mock("vscode", async () => {
  const { fakeVscode } = await import("./fakeVscode");
  state.vscode = fakeVscode();
  return { ...state.vscode, ViewColumn: { Two: 2 }, debug: state.debug };
});
vi.mock("../src/utils/getWorkspaceFiles", () => ({
  getWorkspaceFiles: async () => [],
}));
vi.mock("../src/utils/getWorkspaceFileWatchers", () => ({
  getWorkspaceFileWatchers: () => state.watchers,
}));

const load = async () => {
  const { SparkdownPreviewGamePanelManager } =
    await import("../src/managers/SparkdownPreviewGamePanelManager");
  const { document } = await import("./fakeVscode");
  const manager = new SparkdownPreviewGamePanelManager() as any;
  const posted: any[] = [];
  manager._panel = { webview: { postMessage: (m: unknown) => posted.push(m) } };
  return { manager, posted, document };
};

describe("the Game Preview panel", () => {
  beforeAll(async () => {
    await import("../src/managers/SparkdownPreviewGamePanelManager");
  }, 120_000);

  it("announces the project's open scripts with the editor's text and version", async () => {
    const { manager, posted, document } = await load();
    manager.notifyOpenedTextDocument(
      document("file:///project/main.sd", "scene START\nend", 7),
    );
    manager.notifyClosedTextDocument(document("file:///project/main.sd", ""));
    expect(posted).toEqual([
      expect.objectContaining({
        method: "textDocument/didOpen",
        params: {
          textDocument: {
            uri: "file:///project/main.sd",
            languageId: "sparkdown",
            version: 7,
            text: "scene START\nend",
          },
        },
      }),
      expect.objectContaining({
        method: "textDocument/didClose",
        params: { textDocument: { uri: "file:///project/main.sd" } },
      }),
    ]);
  });

  it("does not announce a view of a script outside the project, or another language", async () => {
    const { manager, posted, document } = await load();
    manager.notifyOpenedTextDocument(
      document("git:/project/main.sd?ref=HEAD", "old", 1, true),
    );
    manager.notifyOpenedTextDocument({
      ...document("file:///project/notes.md", "# notes"),
      languageId: "markdown",
    });
    expect(posted).toEqual([]);
  });

  it("sends edits of the project's scripts only, as it announces only them", async () => {
    const { manager, posted, document } = await load();
    const { Position, Range } = await import("./fakeVscode");
    const change = {
      range: new Range(new Position(0, 0), new Position(0, 0)),
      text: "x",
    };
    manager.notifyChangedTextDocument(
      document("untitled:Untitled-1", "x", 2, true),
      [change],
    );
    manager.notifyChangedTextDocument(
      document("file:///project/main.sd", "x", 2),
      [change],
    );
    expect(posted.map((m) => m.params.textDocument.uri)).toEqual([
      "file:///project/main.sd",
    ]);
  });

  it("announces open scripts and tells listeners each time its player is initialized", async () => {
    const { manager, posted, document } = await load();
    state.vscode.workspace.textDocuments = [
      document("file:///project/main.sd", "scene START\nend", 4),
    ];
    manager.sendRequest = async () => ({});
    let connected = 0;
    manager.onDidConnectPanel(() => connected++);
    await manager.connectAndInitializeWebview(undefined);
    await manager.connectAndInitializeWebview(undefined);
    expect(connected).toBe(2);
    expect(
      posted.filter((m) => m.method === "textDocument/didOpen"),
    ).toHaveLength(2);
    expect(manager.connected).toBe(true);
  });

  it("sends a completion preview notification to the player", async () => {
    const { manager, posted } = await load();
    const params = {
      textDocument: { uri: "file:///project/main.sd", version: 3 },
      session: 1,
      request: 1,
      state: "close" as const,
    };
    manager.notifyPreviewCompletion(params);
    expect(posted).toEqual([
      expect.objectContaining({
        method: "textDocument/previewCompletion",
        params,
      }),
    ]);
  });

  it("follows the active editor's retained caret only while the game preview is visible and stopped", async () => {
    const { manager, posted, document } = await load();
    const { editor, Position, Selection } = await import("./fakeVscode");
    const uri = "file:///project/coin.sd";
    const active = new Position(2, 5);
    const next = editor(document(uri, "define coin as synth with\n  volume = 0.5\n  pitch = { frequency = 660 }\nend"),
      [new Selection(new Position(1, 0), active)]);
    manager._connected = true;
    manager._panel.visible = true;
    await manager.notifyChangedActiveEditor(next);
    expect(posted).toContainEqual(expect.objectContaining({
      method: "textDocument/didSelect",
      params: expect.objectContaining({
        textDocument: { uri }, caret: { line: 2, character: 5 }, userEvent: true,
      }),
    }));
    posted.length = 0;
    manager._gameRunning = true;
    await manager.notifyChangedActiveEditor(next);
    manager._gameRunning = false;
    manager._panel.visible = false;
    await manager.notifyChangedActiveEditor(next);
    expect(posted).toEqual([]);
  });

  it.each(["none", "before the selection", "below the declaration"])("delivers an explicit synth after reveal (edit: %s)", async (edit) => {
    const { manager, posted, document } = await load();
    const { Position, Range } = await import("./fakeVscode");
    const original = "define coin as synth with\nend\nscene start\n  The light is on.\nend\n";
    const source = document("file:///project/voice.sd", original, 1);
    const selection = { type: "synth", uri: source.uri.toString(), line: 0 };
    manager._connected = true;
    manager._panel.visible = false;
    manager._panel.reveal = vi.fn();
    await manager.showPanel({}, source, selection);
    expect(manager._panel.reveal).toHaveBeenCalledWith(2, true);
    const editMessages = () => posted.filter(message => message.method === "preview/editDefinition");
    expect.soft(editMessages()).toEqual([]);
    posted.length = 0;

    if (edit !== "none") {
      const replacesSelection = edit === "before the selection";
      const text = replacesSelection ? "define decoy as synth with\n  pitch = { frequency = 880 }\nend\n" : "Now ";
      const at = replacesSelection ? new Position(0, 0) : new Position(3, 2);
      const contents = replacesSelection ? text + original : original.replace("The light", "Now The light");
      const revised = document(source.uri.toString(), contents, 2);
      manager.notifyChangedTextDocument(revised, [{ range: new Range(at, at), text }]);
      expect(posted.pop()).toMatchObject({ method: "textDocument/didChange", params: { textDocument: { version: 2 } } });
    }
    manager._panel.visible = true;
    manager.notifyDefinitionPreview();
    manager.notifyDefinitionPreview();
    expect(posted[0]).toMatchObject({ method: "preview/configureInspector", params: { visible: true } });
    expect(editMessages()).toEqual(edit === "before the selection" ? [] : [
      expect.objectContaining({ params: { ...selection, sourceVersion: edit === "none" ? 1 : 2 } }),
    ]);
  });

  it.each(["same", "different"])("retains the active caret in split editors with %s documents", async (mode) => {
    const { manager, posted, document } = await load();
    const { editor, Position, Selection } = await import("./fakeVscode");
    const coinDocument = document("file:///project/coin.sd", "");
    const bellDocument = mode === "same" ? coinDocument : document("file:///project/bell.sd", "");
    const coin = editor(coinDocument, [new Selection(new Position(0, 0), new Position(0, 0))]);
    const bell = editor(bellDocument, [new Selection(new Position(0, 0), new Position(2, 4))]);
    state.vscode.window.visibleTextEditors = [coin, bell];
    state.vscode.window.activeTextEditor = bell;
    await manager.notifySelectedEditor(bell.document, bell.selection, true, bell);
    await manager.notifySelectedEditor(coin.document, coin.selection, false, coin);
    state.vscode.window.activeTextEditor = undefined;
    manager._panel.visible = true;
    manager.notifyDefinitionPreview();
    expect(posted).toContainEqual(expect.objectContaining({
      method: "preview/configureInspector",
      params: expect.objectContaining({ caret: { uri: bellDocument.uri.toString(), line: 2, character: 4 } }),
    }));
    state.vscode.window.visibleTextEditors = [];
  });

  it.each(["none", "selected line", "later dialogue"])("delivers a revisioned command when a new preview connects after an edit to %s", async (edit) => {
    const { manager, posted, document } = await load();
    const { editor, Position, Range, Selection } = await import("./fakeVscode");
    const uri = "file:///project/voice.sd";
    const initialText = "define ripple as synth with\n  pitch = { frequency = 330 }\nend\nscene start\n  The harbor is quiet.\nend\n";
    const closed = document(uri, initialText, 1);
    const selected = new Position(1, 2);
    const dialogue = new Position(4, 2);
    const source = editor(closed, [new Selection(selected, selected)]);
    state.vscode.window.activeTextEditor = source;
    state.vscode.workspace.textDocuments = [closed];
    const configuration = vi.spyOn(state.vscode.workspace, "getConfiguration").mockReturnValue({ get: () => false });
    const panel = manager._panel;
    panel.visible = true;
    manager._panel = undefined;
    let finish!: () => void;
    const connecting = new Promise<void>(resolve => { finish = resolve; });
    manager.sendRequest = async () => { await connecting; return {}; };
    manager.createPanel = async (_context: unknown, document: unknown) => {
      manager._panel = panel;
      await manager.connectAndInitializeWebview(document);
    };
    try {
      const open = manager.showPanel({}, closed, { type: "synth", uri, line: selected.line, sourceVersion: 1 });
      if (edit !== "none") {
        const at = edit === "later dialogue" ? dialogue : selected;
        const revised = document(uri, initialText.replace(
          edit === "later dialogue" ? "The harbor" : "330",
          edit === "later dialogue" ? "Beyond the harbor" : "880",
        ), 2);
        state.vscode.window.activeTextEditor = editor(revised, [new Selection(dialogue, dialogue)]);
        state.vscode.workspace.textDocuments = [revised];
        manager.notifyChangedTextDocument(revised, [{ range: new Range(at, at), text: "An edit" }]);
        manager.notifyChangedTextDocument(revised, []);
      }
      finish();
      await open;
      const version = edit === "none" ? 1 : 2;
      const openIndex = posted.findIndex(m => m.method === "textDocument/didOpen");
      expect(posted[openIndex]?.params.textDocument.version).toBe(version);
      expect(posted.filter(m => m.method === "textDocument/didChange")).toHaveLength(edit === "none" ? 0 : 1);
      expect(posted.slice(openIndex + 1)).toContainEqual(expect.objectContaining({
        method: "preview/configureInspector", params: expect.objectContaining({ followsCursor: false }),
      }));
      const edits = posted.slice(openIndex + 1).filter(m => m.method === "preview/editDefinition");
      expect(edits.map(m => m.params)).toEqual(edit === "selected line" ? [] : [{ type: "synth", uri, line: selected.line, sourceVersion: version }]);
    } finally {
      finish();
      configuration.mockRestore();
      state.vscode.workspace.textDocuments = [];
      state.vscode.window.activeTextEditor = undefined;
    }
  });

  it.each([
    ["below every queued declaration", [{ start: [9, 0], end: [9, 0] }]],
    ["through the second declaration", [{ start: [4, 2], end: [4, 8] }]],
    ["as a whole", undefined],
  ] as const)("advances its queued commands by the shared rule for an edit %s", async (_name, ranges) => {
    const { manager, posted, document } = await load();
    const { advanceQueuedDefinitionPoints } = await import("@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages");
    const { editor, Position, Range, Selection } = await import("./fakeVscode");
    const uri = "file:///project/voices.sd";
    const text = "define one as synth with\n  volume = 0.3\nend\ndefine two as synth with\n  volume = 0.4\n  pitch = { frequency = 220 }\nend\n";
    const voices = document(uri, text, 1);
    const other = document("file:///project/other.sd", "define three as synth with\nend\n", 1);
    state.vscode.workspace.textDocuments = [voices, other];
    const configuration = vi.spyOn(state.vscode.workspace, "getConfiguration").mockReturnValue({ get: () => false });
    const panel = manager._panel;
    panel.visible = true;
    panel.reveal = () => {};
    manager._panel = undefined;
    let finish!: () => void;
    const connecting = new Promise<void>(resolve => { finish = resolve; });
    manager.sendRequest = async () => { await connecting; return {}; };
    manager.createPanel = async (_context: unknown, source: unknown) => {
      manager._panel = panel;
      await manager.connectAndInitializeWebview(source);
    };
    const queued = [
      { type: "synth", uri, line: 1, sourceVersion: 1 },
      { type: "synth", uri: other.uri.toString(), line: 0, sourceVersion: 1 },
      { type: "synth", uri, line: 4, sourceVersion: 1 },
    ];
    try {
      const open = manager.showPanel({}, voices, queued[0]);
      for (const point of queued.slice(1)) {
        state.vscode.window.activeTextEditor = editor(point.uri === uri ? voices : other, [new Selection(new Position(point.line, 0), new Position(point.line, 0))]);
        await manager.showPanel({}, point.uri === uri ? voices : other, point);
      }
      const changes = ranges
        ? ranges.map(({ start, end }) => ({ range: new Range(new Position(start[0], start[1]), new Position(end[0], end[1])), text: "edit" }))
        : [{ range: new Range(new Position(0, 0), new Position(7, 0)), text: "define replaced as synth with\nend\n" }];
      const revised = document(uri, text, 2);
      state.vscode.workspace.textDocuments = [revised, other];
      const before = manager._explicitDefinitions;
      manager.notifyChangedTextDocument(revised, changes);
      finish();
      await open;
      const expected = advanceQueuedDefinitionPoints(before, { uri, version: 2 }, changes.map(({ range, text }) => ({
        range: { start: { line: range.start.line, character: range.start.character }, end: { line: range.end.line, character: range.end.character } },
        text,
      }))).map(({ point }) => point);
      expect(posted.filter(m => m.method === "preview/editDefinition").map(m => m.params)).toEqual(expected);
    } finally {
      finish();
      configuration.mockRestore();
      state.vscode.workspace.textDocuments = [];
      state.vscode.window.activeTextEditor = undefined;
    }
  });

  it.each(["kept", "replaced"])("delivers every command made while a new preview connects, in order (second line %s)", async (second) => {
    const { manager, posted, document } = await load();
    const { editor, Position, Range, Selection } = await import("./fakeVscode");
    const one = document("file:///project/one.sd", "define one as synth with\n  volume = 0.3\nend\n", 1);
    const two = document("file:///project/two.sd", "define two as synth with\n  volume = 0.8\nend\n", 1);
    const selected = new Position(1, 2);
    state.vscode.workspace.textDocuments = [one, two];
    const configuration = vi.spyOn(state.vscode.workspace, "getConfiguration").mockReturnValue({ get: () => false });
    const panel = manager._panel;
    panel.visible = true;
    panel.reveal = () => {};
    manager._panel = undefined;
    let finish!: () => void;
    const connecting = new Promise<void>(resolve => { finish = resolve; });
    manager.sendRequest = async () => { await connecting; return {}; };
    manager.createPanel = async (_context: unknown, document: unknown) => {
      manager._panel = panel;
      await manager.connectAndInitializeWebview(document);
    };
    const command = (document: typeof one) => {
      state.vscode.window.activeTextEditor = editor(document, [new Selection(selected, selected)]);
      return manager.showPanel({}, document, { type: "synth", uri: document.uri.toString(), line: selected.line, sourceVersion: 1 });
    };
    try {
      const open = command(one);
      await command(two);
      if (second === "replaced") {
        const revised = document(two.uri.toString(), "define two as synth with\n  pitch = { frequency = 440 }\nend\n", 2);
        state.vscode.workspace.textDocuments = [one, revised];
        manager.notifyChangedTextDocument(revised, [{ range: new Range(selected, new Position(1, 14)), text: "pitch = { frequency = 440 }" }]);
      }
      finish();
      await open;
      const edits = posted.filter(m => m.method === "preview/editDefinition").map(m => m.params);
      const first = { type: "synth", uri: one.uri.toString(), line: 1, sourceVersion: 1 };
      expect(edits).toEqual(second === "kept" ? [first, { type: "synth", uri: two.uri.toString(), line: 1, sourceVersion: 1 }] : [first]);
    } finally {
      finish();
      configuration.mockRestore();
      state.vscode.workspace.textDocuments = [];
      state.vscode.window.activeTextEditor = undefined;
    }
  });

  it.each([
    ["closed", false],
    ["saved while open", true],
    ["changed on disk while closed", false],
    ["created on disk while open", true],
    ["created on disk while closed", false],
  ] as const)("sends a queued command only if its script was not replaced: %s", async (change, kept) => {
    const { manager, posted, document } = await load();
    const { editor, Position, Selection } = await import("./fakeVscode");
    const one = document("file:///project/one.sd", "define one as synth with\n  volume = 0.3\nend\n", 1);
    const two = document("file:///project/two.sd", "define two as synth with\n  volume = 0.8\nend\n", 1);
    const selected = new Position(1, 2);
    type Listener = (uri: { toString(): string }) => void;
    const hooks: Record<"create" | "change", Listener[]> = { create: [], change: [] };
    state.watchers = [{
      onDidCreate: (listener: Listener) => hooks.create.push(listener),
      onDidChange: (listener: Listener) => hooks.change.push(listener),
      onDidDelete: () => {},
    }];
    state.vscode.workspace.textDocuments = [one, two];
    const configuration = vi.spyOn(state.vscode.workspace, "getConfiguration").mockReturnValue({ get: () => false });
    const panel = manager._panel;
    panel.visible = true;
    panel.reveal = () => {};
    manager._panel = undefined;
    let finish!: () => void;
    const connecting = new Promise<void>(resolve => { finish = resolve; });
    manager.sendRequest = async () => { await connecting; return {}; };
    manager.createPanel = async (_context: unknown, document: unknown) => {
      manager._panel = panel;
      await manager.connectAndInitializeWebview(document);
    };
    const command = (document: typeof one) => {
      state.vscode.window.activeTextEditor = editor(document, [new Selection(selected, selected)]);
      return manager.showPanel({}, document, { type: "synth", uri: document.uri.toString(), line: selected.line, sourceVersion: 1 });
    };
    const uri = { toString: () => one.uri.toString() };
    try {
      const open = command(one);
      await command(two);
      if (change === "closed") manager.notifyClosedTextDocument(one);
      if (change.endsWith("while closed")) state.vscode.workspace.textDocuments = [two];
      if (change.startsWith("created")) hooks.create[0]!(uri);
      else if (change !== "closed") hooks.change[0]!(uri);
      finish();
      await open;
      const edits = posted.filter(m => m.method === "preview/editDefinition").map(m => m.params);
      const point = (document: typeof one) => ({ type: "synth", uri: document.uri.toString(), line: 1, sourceVersion: 1 });
      expect(edits).toEqual(kept ? [point(one), point(two)] : [point(two)]);
    } finally {
      finish();
      state.watchers = [];
      configuration.mockRestore();
      state.vscode.workspace.textDocuments = [];
      state.vscode.window.activeTextEditor = undefined;
    }
  });

  it.each(["deleted", "renamed", "deleted and recreated"])("drops only a watched %s script's command made while a new preview connects", async (change) => {
    const { manager, posted, document } = await load();
    const { editor, Position, Selection } = await import("./fakeVscode");
    const one = document("file:///project/one.sd", "define one as synth with\n  volume = 0.3\nend\n", 1);
    const two = document("file:///project/two.sd", "define two as synth with\n  volume = 0.8\nend\n", 1);
    const selected = new Position(1, 2);
    type Listener = (uri: { toString(): string }) => void;
    const deletions: Listener[] = [];
    const creations: Listener[] = [];
    state.watchers = [{
      onDidCreate: (listener: Listener) => creations.push(listener),
      onDidChange: () => {},
      onDidDelete: (listener: Listener) => deletions.push(listener),
    }];
    state.vscode.workspace.textDocuments = [one, two];
    const configuration = vi.spyOn(state.vscode.workspace, "getConfiguration").mockReturnValue({ get: () => false });
    const panel = manager._panel;
    panel.visible = true;
    panel.reveal = () => {};
    manager._panel = undefined;
    let finish!: () => void;
    const connecting = new Promise<void>(resolve => { finish = resolve; });
    manager.sendRequest = async () => { await connecting; return {}; };
    manager.createPanel = async (_context: unknown, document: unknown) => {
      manager._panel = panel;
      await manager.connectAndInitializeWebview(document);
    };
    const command = (document: typeof one) => {
      state.vscode.window.activeTextEditor = editor(document, [new Selection(selected, selected)]);
      return manager.showPanel({}, document, { type: "synth", uri: document.uri.toString(), line: selected.line, sourceVersion: 1 });
    };
    try {
      const open = command(one);
      await command(two);
      expect(deletions).toHaveLength(1);
      deletions[0]!({ toString: () => one.uri.toString() });
      const replacement = change === "renamed"
        ? document("file:///project/renamed.sd", "define one as synth with\n  volume = 0.3\nend\n", 1)
        : change === "deleted and recreated"
          ? document(one.uri.toString(), "define oboe as synth with\n  volume = 1\nend\n", 1)
          : undefined;
      if (replacement) {
        creations[0]!({ toString: () => replacement.uri.toString() });
        state.vscode.workspace.textDocuments = [replacement, two];
        await command(replacement);
      }
      finish();
      await open;
      const edits = posted.filter(m => m.method === "preview/editDefinition").map(m => m.params);
      expect(edits).toEqual([
        { type: "synth", uri: two.uri.toString(), line: 1, sourceVersion: 1 },
        ...(replacement ? [{ type: "synth", uri: replacement.uri.toString(), line: 1, sourceVersion: 1 }] : []),
      ]);
    } finally {
      finish();
      state.watchers = [];
      configuration.mockRestore();
      state.vscode.workspace.textDocuments = [];
      state.vscode.window.activeTextEditor = undefined;
    }
  });

  it("keeps the stopped preview's synth inspector during a debug session with no game running", async () => {
    const { manager, posted, document } = await load();
    const { editor, Position, Selection } = await import("./fakeVscode");
    const uri = "file:///project/coin.sd";
    const source = document(uri, "scene start\n  The coin glints.\nend\ndefine coin as synth with\n  shape = \"triangle\"\nend\n", 1);
    const header = new Position(3, 8);
    const next = editor(source, [new Selection(header, header)]);
    state.debug.activeDebugSession = { id: "spark-game" };
    state.vscode.window.activeTextEditor = next;
    try {
      manager._connected = true;
      manager._panel.visible = true;
      manager._panel.reveal = vi.fn();
      manager.notifyDefinitionPreview();
      expect(posted.findLast((m) => m.method === "preview/configureInspector")?.params).toMatchObject({
        visible: true, caret: { uri, line: 3, character: 8 },
      });
      posted.length = 0;
      await manager.notifyChangedActiveEditor(next);
      expect(posted).toContainEqual(expect.objectContaining({
        method: "textDocument/didSelect",
        params: expect.objectContaining({ textDocument: { uri }, caret: { line: 3, character: 8 } }),
      }));
      posted.length = 0;
      await manager.showPanel({}, source, { type: "synth", uri, line: 3 });
      expect(manager._panel.reveal).toHaveBeenCalledWith(2, true);
      expect(posted.filter((m) => m.method === "preview/editDefinition").map((m) => m.params))
        .toEqual([{ type: "synth", uri, line: 3, sourceVersion: 1 }]);
      posted.length = 0;
      manager._gameRunning = true;
      await manager.showPanel({}, source, { type: "synth", uri, line: 3 });
      await manager.notifyChangedActiveEditor(next);
      expect(posted).toEqual([]);
    } finally {
      state.debug.activeDebugSession = undefined;
      state.vscode.window.activeTextEditor = undefined;
    }
  });

  it("takes previews only while open, connected and not playing", async () => {
    const { manager } = await load();
    manager._connected = true;
    expect(manager.canPreviewCompletions).toBe(true);
    manager._gameRunning = true;
    expect(manager.canPreviewCompletions).toBe(false);
    manager._gameRunning = false;
    manager._panel = undefined;
    expect(manager.canPreviewCompletions).toBe(false);
  });
});
