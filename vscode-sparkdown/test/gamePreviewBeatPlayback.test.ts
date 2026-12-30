import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  workspaceSettings: {} as Record<string, unknown>,
  activeTextEditor: undefined as import("vscode").TextEditor | undefined,
  commands: new Map<string, () => unknown>(),
  executed: [] as unknown[][],
  configurationListeners: [] as ((change: {
    affectsConfiguration: (section: string) => boolean;
  }) => void)[],
}));

vi.mock("vscode", async () => {
  const { fakeVscode } = await import("./fakeVscode");
  const vscode = fakeVscode();
  const section = (name: string) => {
    const identifier = (key: string) => `${name}.${key}`;
    const read = (key: string) =>
      state.workspaceSettings[identifier(key)] ?? state.settings[identifier(key)];
    return new Proxy(
      {
        get: read,
        toJSON: () => ({}),
        inspect: (key: string) => ({ workspaceValue: state.workspaceSettings[identifier(key)] }),
        update: async (key: string, value: unknown, target: number) => {
          (target === 2 ? state.workspaceSettings : state.settings)[identifier(key)] = value;
        },
      },
      {
        get: (target, key) =>
          typeof key === "string" && key in target
            ? (target as any)[key]
            : typeof key === "string"
              ? read(key)
              : undefined,
      },
    );
  };
  const disposable = () => ({ dispose: () => {} });
  return {
    ...vscode,
    commands: {
      ...vscode.commands,
      executeCommand: async (...args: unknown[]) => {
        state.executed.push(args);
      },
      registerCommand: (id: string, handler: () => unknown) => {
        state.commands.set(id, handler);
        return disposable();
      },
    },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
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
      get activeTextEditor() { return state.activeTextEditor; },
      showErrorMessage: () => Promise.resolve(undefined),
      onDidChangeTextEditorVisibleRanges: disposable,
      registerWebviewPanelSerializer: disposable,
    },
    workspace: {
      ...vscode.workspace,
      onDidChangeConfiguration: (
        listener: (change: {
          affectsConfiguration: (section: string) => boolean;
        }) => void,
      ) => {
        state.configurationListeners.push(listener);
        return disposable();
      },
      getConfiguration: (name: string) => section(name),
    },
  };
});
vi.mock("../src/utils/getWorkspaceFiles", () => ({
  getWorkspaceFiles: async () => [],
}));
vi.mock("../src/utils/getWorkspaceFileWatchers", () => ({
  getWorkspaceFileWatchers: () => [],
}));

const AUTO_PLAY = "sparkdown.game.previewAutoPlayBeats";
const PLAY_AUDIO = "sparkdown.game.previewPlayAudio";
const PLAY_INSPECTOR_AUDIO = "sparkdown.game.previewPlayInspectorAudio";
const FOLLOWS_CURSOR = "sparkdown.game.previewSynchronizedWithCursor";
const FOLLOWS_PLAYED = "sparkdown.game.previewFollowsPlayed";
const STARTING_MODE = "sparkdown.game.previewStartingMode";
const REDUCE_MOTION = "workbench.reduceMotion";

beforeAll(async () => {
  await import("../src/utils/activatePreviewGamePanel");
}, 300_000);

const memento = () => {
  const values = new Map<string, unknown>();
  return {
    get: (key: string, fallback?: unknown) =>
      values.has(key) ? values.get(key) : fallback,
    update: async (key: string, value: unknown) => {
      values.set(key, value);
    },
  };
};

const open = async () => {
  const { SparkdownPreviewGamePanelManager } =
    await import("../src/managers/SparkdownPreviewGamePanelManager");
  const manager = new SparkdownPreviewGamePanelManager();
  const posted: any[] = [];
  let receive!: (message: unknown) => Promise<void>;
  const panel = {
    visible: true,
    webview: {
      cspSource: "csp",
      html: "",
      asWebviewUri: (uri: { toString(): string }) => uri,
      postMessage: (message: any) => {
        posted.push(message);
        if (message?.id != null && message.method && !("result" in message)) {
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
    workspaceState: memento(),
    globalState: memento(),
    subscriptions: [],
  } as any;
  await manager.initializePanel(panel as any, context, undefined);
  const sent = (method: string) =>
    posted.filter((m) => m.method === method).map((m) => m.params.enabled);
  return {
    manager,
    panel,
    posted,
    receive: (m: unknown) => receive(m),
    connect: () =>
      receive({
        jsonrpc: "2.0",
        method: "preview/connected",
        params: { type: "game" },
      }),
    autoPlay: () => sent("preview/setAutoPlayBeats"),
    playAudio: () => sent("preview/setPlayAudio"),
  };
};

const manifest = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

describe("the Game Preview's beat playback settings", () => {
  beforeEach(() => {
    state.settings = {};
    state.workspaceSettings = {};
    state.activeTextEditor = undefined;
    state.commands.clear();
    state.configurationListeners = [];
  });

  it("sends the source caret when cursor following is re-enabled without a selection event", async () => {
    const preview = await open();
    state.settings[FOLLOWS_CURSOR] = false;
    const uri = "file:///workspace/main.sd";
    const caretAt = (line: number) => ({
      document: { languageId: "sparkdown", uri: { toString: () => uri } },
      selection: { active: { line } },
    }) as import("vscode").TextEditor;
    state.activeTextEditor = caretAt(2);
    preview.manager.notifyConfiguredWorkspace();
    state.activeTextEditor = caretAt(8);
    state.settings[FOLLOWS_CURSOR] = true;
    preview.manager.notifyConfiguredWorkspace();
    expect(preview.posted.findLast((message) => message.method === "preview/configureInspector")?.params)
      .toMatchObject({ followsCursor: true, caret: { uri, line: 8 } });
  });

  it("keeps the active endpoint of a selected range for game following", async () => {
    const preview = await open();
    const start = { line: 2, character: 0 };
    const end = { line: 9, character: 3 };
    const document = {
      uri: { toString: () => "file:///workspace/main.sd" }, version: 1,
    } as import("vscode").TextDocument;
    for (const active of [end, start]) {
      const selection = { start, end, active } as import("vscode").Selection;
      const editor = { document, selection } as import("vscode").TextEditor;
      await preview.manager.notifySelectedEditor(document, selection, true, editor);
      expect(preview.posted.findLast((message) => message.method === "textDocument/didSelect")?.params)
        .toMatchObject({ selectedRange: { start, end }, caret: active });
    }
  });

  it("declares its settings beside the cursor setting, following played choices and values on and the others off", () => {
    const preview = manifest.contributes.configuration.find(
      (c: { title: string }) => c.title === "Sparkdown Preview",
    );
    const keys = Object.keys(preview.properties);
    expect(keys.slice(keys.indexOf(FOLLOWS_CURSOR), keys.indexOf(FOLLOWS_CURSOR) + 4)).toEqual([
      FOLLOWS_CURSOR,
      FOLLOWS_PLAYED,
      AUTO_PLAY,
      PLAY_AUDIO,
    ]);
    expect(preview.properties[FOLLOWS_PLAYED]).toEqual({
      type: "boolean",
      default: true,
      description:
        "The stopped preview takes the options you last chose while playing, and starts each scene with the values your last run brought into it.",
    });
    expect(preview.properties[AUTO_PLAY]).toEqual({
      type: "boolean",
      default: false,
      description:
        "When the caret lands on a line, its beat plays once, as it would in the game. Needs the game preview to follow the cursor, and stays off while VS Code reduces motion.",
    });
    expect(preview.properties[PLAY_AUDIO]).toEqual({
      type: "boolean",
      default: false,
      description:
        "Beats played in the preview play their sound, as Play From Here would. The Game Preview can stay silent until you first click or press a key in it.",
    });
  });

  it("sends both settings, off, when the preview connects with nothing set", async () => {
    const preview = await open();
    await preview.connect();
    expect(preview.autoPlay()).toEqual([false]);
    expect(preview.playAudio()).toEqual([false]);
  });

  it.each([
    ["followsCursor", FOLLOWS_CURSOR, false, true],
    ["followsPlayed", FOLLOWS_PLAYED, false, true],
    ["autoPlayBeats", AUTO_PLAY, true, false],
    ["playAudio", PLAY_AUDIO, true, false],
    ["playInspectorAudio", PLAY_INSPECTOR_AUDIO, false, true],
    ["startingMode", STARTING_MODE, "interactiveFiction", "visualNovel"],
  ] as const)(
    "writes a press on %s where the setting in effect is",
    async (setting, key, pressed, pressedBack) => {
      const preview = await open();
      await preview.connect();
      const press = (value: unknown) =>
        preview.receive({
          jsonrpc: "2.0",
          method: "preview/changeSetting",
          params: { setting, value },
        });
      await press(pressed);
      expect(state.settings).toEqual({ [key]: pressed });
      expect(state.workspaceSettings).toEqual({});
      state.workspaceSettings[key] = pressed;
      await press(pressedBack);
      expect(state.settings).toEqual({ [key]: pressed });
      expect(state.workspaceSettings).toEqual({ [key]: pressedBack });
    },
  );

  it("sends the menu's values on connecting and after each change of a setting or the motion preference", async () => {
    const { activatePreviewGamePanel } =
      await import("../src/utils/activatePreviewGamePanel");
    const { SparkdownPreviewGamePanelManager } =
      await import("../src/managers/SparkdownPreviewGamePanelManager");
    await activatePreviewGamePanel({ subscriptions: [] } as any);
    const preview = await open();
    (SparkdownPreviewGamePanelManager as any)._instance = preview.manager;
    const latest = () =>
      preview.posted.findLast((m) => m.method === "preview/configureSettings")
        ?.params;
    const change = (key: string, value: unknown) => {
      state.settings[key] = value;
      preview.posted.length = 0;
      state.configurationListeners.forEach((listener) =>
        listener({
          affectsConfiguration: (s: string) => key === s || key.startsWith(`${s}.`),
        }),
      );
    };
    await preview.connect();
    const values = {
      followsCursor: true,
      followsPlayed: true,
      autoPlayBeats: false,
      playAudio: false,
      playInspectorAudio: true,
      startingMode: "visualNovel",
      autoPlayHeldOff: false,
    };
    expect(latest()).toEqual(values);
    change(AUTO_PLAY, true);
    expect(latest()).toEqual(Object.assign(values, { autoPlayBeats: true }));
    change(PLAY_AUDIO, true);
    expect(latest()).toEqual(Object.assign(values, { playAudio: true }));
    change(PLAY_INSPECTOR_AUDIO, false);
    expect(latest()).toEqual(Object.assign(values, { playInspectorAudio: false }));
    change(FOLLOWS_PLAYED, false);
    expect(latest()).toEqual(Object.assign(values, { followsPlayed: false }));
    change(FOLLOWS_PLAYED, true);
    expect(latest()).toEqual(Object.assign(values, { followsPlayed: true }));
    change(STARTING_MODE, "interactiveFiction");
    expect(latest()).toEqual(
      Object.assign(values, { startingMode: "interactiveFiction" }),
    );
    change(FOLLOWS_CURSOR, false);
    expect(latest()).toEqual(
      Object.assign(values, { followsCursor: false, autoPlayHeldOff: true }),
    );
    change(FOLLOWS_CURSOR, true);
    expect(latest()).toEqual(
      Object.assign(values, { followsCursor: true, autoPlayHeldOff: false }),
    );
    change(REDUCE_MOTION, "on");
    expect(latest()).toEqual(Object.assign(values, { autoPlayHeldOff: true }));
    change(REDUCE_MOTION, "auto");
    expect(latest()).toEqual(Object.assign(values, { autoPlayHeldOff: false }));
    preview.posted.length = 0;
    await preview.receive({ systemReducesMotion: true });
    expect(latest()).toEqual(Object.assign(values, { autoPlayHeldOff: true }));
    preview.posted.length = 0;
    await preview.receive({ systemReducesMotion: false });
    expect(latest()).toEqual(Object.assign(values, { autoPlayHeldOff: false }));
  });

  it("opens VS Code's Settings at the Sparkdown Preview settings", async () => {
    const preview = await open();
    state.executed = [];
    await preview.receive({
      jsonrpc: "2.0",
      method: "preview/openSettings",
      params: {},
    });
    expect(state.executed).toEqual([
      ["workbench.action.openSettings", "@ext:impowergames.sparkdown preview"],
    ]);
    expect(`${manifest.publisher}.${manifest.name}`).toBe("impowergames.sparkdown");
  });

  it("sends both settings, on, when the preview connects with them set", async () => {
    state.settings[AUTO_PLAY] = true;
    state.settings[PLAY_AUDIO] = true;
    const preview = await open();
    await preview.connect();
    expect(preview.autoPlay()).toEqual([true]);
    expect(preview.playAudio()).toEqual([true]);
  });

  it("sends each setting again only when its value changes", async () => {
    const { activatePreviewGamePanel } =
      await import("../src/utils/activatePreviewGamePanel");
    const { SparkdownPreviewGamePanelManager } =
      await import("../src/managers/SparkdownPreviewGamePanelManager");
    await activatePreviewGamePanel({ subscriptions: [] } as any);
    const preview = await open();
    (SparkdownPreviewGamePanelManager as any)._instance = preview.manager;
    await preview.connect();
    const change = (section: string) =>
      state.configurationListeners.forEach((listener) =>
        listener({
          affectsConfiguration: (s: string) =>
            section === s || section.startsWith(`${s}.`),
        }),
      );
    state.settings[AUTO_PLAY] = true;
    change(AUTO_PLAY);
    state.settings[PLAY_AUDIO] = true;
    change(PLAY_AUDIO);
    change("sparkdown.game.previewStartingMode");
    state.settings[PLAY_AUDIO] = false;
    change(PLAY_AUDIO);
    expect(preview.autoPlay()).toEqual([false, true]);
    expect(preview.playAudio()).toEqual([false, true, false]);
  });

  it("keeps auto-play off while the preview does not follow the cursor", async () => {
    state.settings[AUTO_PLAY] = true;
    state.settings[FOLLOWS_CURSOR] = false;
    const preview = await open();
    await preview.connect();
    state.settings[FOLLOWS_CURSOR] = true;
    preview.manager.notifyConfiguredWorkspace();
    expect(preview.autoPlay()).toEqual([false, true]);
  });

  it.each([
    ["on", false, false],
    ["on", true, false],
    ["auto", true, false],
    ["auto", false, true],
    ["off", true, true],
    [undefined, true, false],
    [undefined, false, true],
  ] as const)(
    "with reduceMotion %s and the system reducing motion %s, auto-play is %s",
    async (reduceMotion, systemReduces, enabled) => {
      state.settings[AUTO_PLAY] = true;
      state.settings[REDUCE_MOTION] = reduceMotion;
      const preview = await open();
      await preview.receive({ systemReducesMotion: systemReduces });
      await preview.connect();
      expect(preview.autoPlay().at(-1)).toBe(enabled);
      expect(preview.playAudio()).toEqual([false]);
    },
  );

  it("follows the system's motion setting while reduceMotion is auto", async () => {
    state.settings[AUTO_PLAY] = true;
    state.settings[REDUCE_MOTION] = "auto";
    const preview = await open();
    await preview.connect();
    await preview.receive({ systemReducesMotion: true });
    await preview.receive({ systemReducesMotion: false });
    expect(preview.autoPlay()).toEqual([true, false, true]);
  });

  it("applies a change of VS Code's reduce motion setting", async () => {
    const { activatePreviewGamePanel } =
      await import("../src/utils/activatePreviewGamePanel");
    const { SparkdownPreviewGamePanelManager } =
      await import("../src/managers/SparkdownPreviewGamePanelManager");
    await activatePreviewGamePanel({ subscriptions: [] } as any);
    state.settings[AUTO_PLAY] = true;
    state.settings[REDUCE_MOTION] = "off";
    const preview = await open();
    (SparkdownPreviewGamePanelManager as any)._instance = preview.manager;
    await preview.connect();
    state.settings[REDUCE_MOTION] = "on";
    state.configurationListeners.forEach((listener) =>
      listener({
        affectsConfiguration: (s: string) =>
          s === "workbench.reduceMotion" || s === "workbench",
      }),
    );
    expect(preview.autoPlay()).toEqual([true, false]);
  });
});

describe("the Game Preview's Replay beat control and command", () => {
  beforeEach(() => {
    state.settings = {};
    state.commands.clear();
  });

  it("puts the Replay beat control in the Game Preview's bar", async () => {
    const preview = await open();
    const player = preview.panel.webview.html.match(
      /<spark-web-player\b[^>]*>/,
    )?.[0];
    expect(player).toBe("<spark-web-player toolbar run-button replay-button placeholders>");
  });

  it("plays the shown beat from its command", async () => {
    const { activatePreviewGamePanel } =
      await import("../src/utils/activatePreviewGamePanel");
    const { SparkdownPreviewGamePanelManager } =
      await import("../src/managers/SparkdownPreviewGamePanelManager");
    await activatePreviewGamePanel({ subscriptions: [] } as any);
    const preview = await open();
    (SparkdownPreviewGamePanelManager as any)._instance = preview.manager;
    await state.commands.get("sparkdown.game.replayBeat")!();
    const requests = preview.posted.filter(
      (m) => m.method === "preview/playBeat",
    );
    expect(requests).toEqual([
      { jsonrpc: "2.0", method: "preview/playBeat", id: expect.anything(), params: {} },
    ]);
  });

  it("binds the command to the web editor's shortcut in the editor and the preview", () => {
    const command = manifest.contributes.commands.find(
      (c: { command: string }) => c.command === "sparkdown.game.replayBeat",
    );
    expect(command).toMatchObject({ title: "Replay Beat", category: "Sparkdown" });
    expect(
      manifest.contributes.keybindings.filter(
        (k: { command: string }) => k.command === "sparkdown.game.replayBeat",
      ),
    ).toEqual([
      {
        command: "sparkdown.game.replayBeat",
        when: "(editorTextFocus && editorLangId == sparkdown && !findWidgetVisible) || activeWebviewPanelId == 'sparkdown-preview-game'",
        key: "ctrl+alt+enter",
        mac: "cmd+alt+enter",
      },
    ]);
  });
});

describe("the Game Preview webview's host reports", () => {
  it("labels the Replay beat shortcut for the platform", async () => {
    const { replayBeatShortcut } = await import("../src/utils/gamePreviewWebview");
    expect(replayBeatShortcut("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(
      "Ctrl+Alt+Enter",
    );
    expect(replayBeatShortcut("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")).toBe(
      "⌥⌘Enter",
    );
  });
});
