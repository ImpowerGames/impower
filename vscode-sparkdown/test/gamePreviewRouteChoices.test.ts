import type { PreviewRouteDecision } from "@impower/spark-engine/src/game/core/types/PreviewRoute";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  follows: undefined as boolean | undefined,
  editors: [] as any[],
}));

vi.mock("vscode", async () => {
  const { fakeVscode } = await import("./fakeVscode");
  const vscode = fakeVscode();
  const disposable = () => ({ dispose: () => {} });
  return {
    ...vscode,
    ViewColumn: { Two: 2 },
    OverviewRulerLane: { Full: 7 },
    ThemeColor: class {},
    Uri: {
      parse: (uri: string) => ({ toString: () => uri }),
      joinPath: (_base: unknown, ...parts: string[]) => parts.join("/"),
    },
    debug: {
      activeDebugSession: undefined,
      onDidChangeActiveDebugSession: disposable,
      onDidStartDebugSession: disposable,
      onDidTerminateDebugSession: disposable,
    },
    window: {
      ...vscode.window,
      get visibleTextEditors() {
        return state.editors;
      },
      createTextEditorDecorationType: (options: any) => ({
        icon: options.dark?.gutterIconPath,
        dispose: () => {},
      }),
      onDidChangeVisibleTextEditors: disposable,
      showErrorMessage: () => Promise.resolve(undefined),
    },
    workspace: {
      ...vscode.workspace,
      getConfiguration: () => ({
        get: (key: string) =>
          key === "previewFollowsPlayed" ? state.follows : undefined,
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

const MAIN = "file:///project/main.sd";
const PIN = { uri: MAIN, line: 2, offer: 1 };
const PLAYED = { uri: MAIN, line: 4, offer: 1 };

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
  const { SparkdownRoutePinsManager } =
    await import("../src/managers/SparkdownRoutePinsManager");
  const context = {
    extensionUri: "ext",
    workspaceState: memento(),
    globalState: memento(),
    subscriptions: [],
  } as any;
  const choices = new SparkdownRoutePinsManager();
  (SparkdownRoutePinsManager as any)._instance = choices;
  choices.activate(context);
  const manager = new SparkdownPreviewGamePanelManager();
  (SparkdownPreviewGamePanelManager as any)._instance = manager;
  const posted: any[] = [];
  let receive!: (message: unknown) => Promise<void>;
  const panel = {
    webview: {
      cspSource: "csp",
      html: "",
      asWebviewUri: (uri: unknown) => uri,
      postMessage: (message: any) => {
        posted.push(message);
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
  await manager.initializePanel(panel as any, context, undefined);
  const change = async (params: unknown) => {
    await receive({
      jsonrpc: "2.0",
      method: "preview/changeRoutePins",
      id: "change",
      params,
    });
    return posted.findLast((m) => m.id === "change" && "result" in m)?.result;
  };
  return {
    context,
    manager,
    posted,
    change,
    receive: (message: unknown) => receive(message),
    sent: () =>
      posted.findLast((m) => m.method === "preview/setRoutePins")?.params,
  };
};

beforeAll(async () => {
  await import("../src/utils/activateExecutionLineDecorator");
  await import("../src/managers/SparkdownPreviewGamePanelManager");
}, 300_000);

beforeEach(() => {
  state.follows = undefined;
  state.editors = [];
});

describe("the choices the extension keeps for the Game Preview's routes", () => {
  it("are answered and sent back, pins and played choices together", async () => {
    const { change, sent } = await open();

    expect(await change({ add: [PIN] })).toEqual({ pins: [PIN], played: [] });
    expect(await change({ played: { add: [PLAYED] } })).toEqual({
      pins: [PIN],
      played: [PLAYED],
    });
    expect(sent()).toEqual({
      pins: [PIN],
      played: [PLAYED],
      followPlayed: true,
    });
  });

  it("are sent to a player that has just mounted, an empty list of played choices included", async () => {
    const { posted, change, receive, sent } = await open();
    const connect = () =>
      receive({
        jsonrpc: "2.0",
        method: "preview/connected",
        params: { type: "game" },
      });
    void connect();
    expect(sent()).toEqual({ pins: [], played: [], followPlayed: true });
    await change({ add: [PIN], played: { add: [PLAYED] } });
    state.follows = false;
    posted.length = 0;

    void connect();

    expect(sent()).toEqual({
      pins: [PIN],
      played: [PLAYED],
      followPlayed: false,
    });
  });

  it("are sent again, played choices included, when the setting changes", async () => {
    const { manager, posted, change, sent } = await open();
    await change({ played: { add: [PLAYED] } });

    for (const follows of [false, true]) {
      state.follows = follows;
      posted.length = 0;
      manager.notifyConfiguredWorkspace();
      expect(sent()).toEqual({
        pins: [],
        played: [PLAYED],
        followPlayed: follows,
      });
    }
  });
});

describe("the gutter's marks on the options the previewed route took", () => {
  const LINES = [
    "scene start",
    "choose",
    "+ [A]",
    "A beat.",
    "+ [*B*]",
    "B beat.",
    "end",
    "fin",
    "end",
  ];

  const location = (line: number) => ({
    uri: MAIN,
    range: {
      start: { line, character: 0 },
      end: { line, character: LINES[line]!.length },
    },
  });

  const option = (line: number, text: string) => ({
    text,
    location: location(line),
    offer: 1,
  });

  const taking = (
    line: number,
    decision: Partial<PreviewRouteDecision>,
  ): PreviewRouteDecision => ({
    kind: "auto",
    location: location(line),
    text: line === 2 ? "A" : "*B*",
    meeting: 1,
    options: [option(2, "A"), { ...option(4, "*B*"), played: true }],
    ...decision,
  });

  const marked = async (decision: PreviewRouteDecision) => {
    const preview = await open();
    await preview.change({ add: [PIN], played: { add: [PLAYED] } });
    const drawn = new Map<string, { line: number; text: string }[]>();
    state.editors = [
      {
        document: {
          uri: { toString: () => MAIN },
          languageId: "sparkdown",
          lineCount: LINES.length,
          lineAt: (line: number) => ({ range: { line } }),
        },
        setDecorations: (type: any, marks: any[]) => {
          if (type.icon) {
            drawn.set(
              type.icon,
              marks.map((mark) => ({
                line: mark.range.line,
                text: mark.hoverMessage,
              })),
            );
          }
        },
      },
    ];
    const { activateExecutionLineDecorator } =
      await import("../src/utils/activateExecutionLineDecorator");
    activateExecutionLineDecorator(preview.context);
    await preview.receive({
      jsonrpc: "2.0",
      method: "game/executed",
      params: {
        executedLines: {},
        state: "previewing",
        route: {
          start: { location: location(0), scene: "start" },
          target: location(7),
          decisions: [decision],
        },
      },
    });
    const marks = () =>
      [...drawn].flatMap(([icon, at]) =>
        at.map(({ line, text }) => [icon, line, text]),
      );
    return { ...preview, marks };
  };

  it("show the Played mark on a played option, with the entry's sentence on hover", async () => {
    const { marks } = await marked(taking(4, { kind: "played" }));

    expect(marks()).toEqual([
      [
        "out/data/route-played-dark.svg",
        4,
        "The preview takes the option you last played here\\. It is not pinned; pin it to make the preview take it every time\\.",
      ],
    ]);
  });

  it("say why a played option was not taken, as the route list does, with its text as written", async () => {
    const { marks, change } = await marked(
      taking(2, { playedNotFollowed: "route" }),
    );

    expect(marks()).toEqual([
      [
        "out/data/route-auto-dark.svg",
        2,
        'You last played "\\*B\\*" here\\. The preview takes "A" because "\\*B\\*" does not reach line 8 without forcing a condition or dropping a pin\\.',
      ],
    ]);

    await change({ removeAll: true });

    expect(marks()[0]![2]).toMatch(/without forcing a condition\\\.$/);
  });

  it("show no Played mark while the preview does not follow played choices", async () => {
    state.follows = false;
    const { marks } = await marked(taking(4, { kind: "played" }));

    expect(marks().map(([icon]) => icon)).toEqual([
      "out/data/route-auto-dark.svg",
    ]);
  });
});
