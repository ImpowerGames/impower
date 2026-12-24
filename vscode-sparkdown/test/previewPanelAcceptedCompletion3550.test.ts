import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FakeVscode } from "./fakeVscode";

const state = vi.hoisted(() => ({ vscode: null as unknown as FakeVscode }));

vi.mock("vscode", async () => {
  const { fakeVscode } = await import("./fakeVscode");
  const vscode = (state.vscode = fakeVscode());
  const disposable = () => ({ dispose: () => {} });
  return {
    ...vscode,
    commands: { ...vscode.commands, registerCommand: disposable },
    ViewColumn: { Two: 2 },
    debug: { activeDebugSession: undefined, onDidChangeActiveDebugSession: disposable },
    window: {
      ...vscode.window,
      onDidChangeTextEditorVisibleRanges: disposable,
      registerWebviewPanelSerializer: disposable,
    },
    workspace: { ...vscode.workspace, onDidChangeConfiguration: disposable },
  };
});
vi.mock("../src/utils/getWorkspaceFiles", () => ({ getWorkspaceFiles: async () => [] }));
vi.mock("../src/utils/getWorkspaceFileWatchers", () => ({ getWorkspaceFileWatchers: () => [] }));

const URI = "file:///project/main.sd";
const TEXT = ["scene START", "  [[mia_]]", "end"].join("\n");

describe("an edit the extension sends to the Game Preview (I-3550)", () => {
  let posted: any[] = [];
  let completions: typeof import("../src/utils/activateCompletionPreview");
  let fake: typeof import("./fakeVscode");

  beforeAll(async () => {
    fake = await import("./fakeVscode");
    const { SparkdownPreviewGamePanelManager } = await import("../src/managers/SparkdownPreviewGamePanelManager");
    const { activatePreviewGamePanel } = await import("../src/utils/activatePreviewGamePanel");
    completions = await import("../src/utils/activateCompletionPreview");
    const context = { subscriptions: [] } as never;
    void activatePreviewGamePanel(context);
    completions.activateCompletionPreview(context);
    Object.assign(SparkdownPreviewGamePanelManager.instance, {
      _panel: { webview: { postMessage: (message: unknown) => posted.push(message) } },
      _connected: true,
    });
  }, 120_000);

  beforeEach(() => {
    posted = [];
  });

  const at = (line: number, character: number) => new fake.Position(line, character);

  const highlight = (text: string, version: number) => {
    const doc = fake.document(URI, TEXT, version);
    const editor = fake.editor(doc, [new fake.Selection(at(1, 8), at(1, 8))]);
    state.vscode.window.activeTextEditor = editor;
    state.vscode.window.visibleTextEditors = [editor];
    completions.offerCompletions(doc as never, [{ label: text, insertText: text, range: new fake.Range(at(1, 4), at(1, 8)) }] as never);
    state.vscode.registered.inlineProviders[0]!.provider.provideInlineCompletionItems(doc, at(1, 8), {
      selectedCompletionInfo: { range: new fake.Range(at(1, 4), at(1, 8)), text },
    });
  };

  const change = (text: string, version: number, from = 4) =>
    state.vscode.emitters.changeTextDocument.fire({
      document: fake.document(URI, TEXT, version),
      contentChanges: [{ range: new fake.Range(at(1, from), at(1, 8)), text }],
    });

  const sent = () => posted.filter((m) => m.method === "textDocument/didChange").map((m) => m.params.acceptsCompletion);

  it("says it accepts the highlighted suggestion, though it is sent before the suggestion closes", () => {
    highlight("mia_sad", 3);
    posted = [];
    change("mia_sad", 4);
    expect(posted.map((m) => m.method)).toEqual(["textDocument/didChange", "textDocument/previewCompletion"]);
    expect(sent()).toEqual([true]);
    expect(posted[1].params).toMatchObject({ state: "close", accepted: { version: 3 } });
    change("mia_sad", 5);
    expect(sent()).toEqual([true, undefined]);
  });

  it("says nothing of the kind for a key typed, another suggestion's text or a later revision", () => {
    highlight("mia_sad", 3);
    change("s", 4, 8);
    highlight("mia_sad", 4);
    change("mia_happy", 5);
    highlight("mia_sad", 5);
    change("mia_sad", 7);
    expect(sent()).toEqual([undefined, undefined, undefined]);
  });

  it("says nothing of the kind when no suggestion is highlighted", () => {
    change("mia_sad", 8);
    expect(sent()).toEqual([undefined]);
  });
});
