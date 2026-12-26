import {
  acceptCompletion,
  autocompletion,
  CompletionContext,
  completionStatus,
  currentCompletions,
  startCompletion,
  type Completion,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { history, undo } from "@codemirror/commands";
import { EditorState, type Extension, type Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type * as lsp from "vscode-languageserver-protocol";
import { TextDocument } from "vscode-languageserver-textdocument";
import { completionChanges, completionPreview, serverCompletions, serverCompletionSource, type CompletionPreviewEvent } from "../src/completion";
import { LSPPlugin } from "../src/plugin";
import { convertToChangeEvents } from "../src/pos";
import { getDocumentVersion, versioning } from "../src/version";

const views: EditorView[] = [];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const view of views.splice(0)) view.destroy();
});

const range = (from: number, to: number): lsp.Range => ({
  start: { line: 0, character: from },
  end: { line: 0, character: to },
});

function editing(doc: string, response: lsp.CompletionItem[] | lsp.CompletionList, extensions: Extension = []) {
  const pos = doc.length;
  const view = new EditorView({
    state: EditorState.create({ doc, selection: { anchor: pos }, extensions }),
    parent: document.body,
  });
  views.push(view);
  vi.spyOn(LSPPlugin, "get").mockReturnValue({
    client: {
      hasCapability: () => true,
      sync: () => undefined,
      cancelRequest: () => undefined,
      serverCapabilities: { completionProvider: { triggerCharacters: ["."] } },
      request: async () => response,
    },
    toPosition: () => ({ line: 0, character: pos }),
    docToHTML: (text: string) => `<p>${text}</p>`,
  } as any);
  return view;
}

async function offered(doc: string, response: lsp.CompletionItem[] | lsp.CompletionList) {
  const view = editing(doc, response);
  const context = new CompletionContext(view.state, doc.length, true, view);
  const result = (await serverCompletionSource(context)) as CompletionResult;
  return { view, result, option: result.options[0]! };
}

const METHOD: lsp.CompletionItem = {
  label: "sub",
  textEdit: { range: range(2, 4), newText: "sub($0)" },
  insertTextFormat: 2,
  additionalTextEdits: [{ range: range(1, 2), newText: ":" }],
};

const URI = "file:///project/main.sd";

function announcing(doc: string) {
  const registry = new SparkdownDocumentRegistry([]);
  registry.add({ textDocument: { uri: URI, languageId: "sparkdown", version: 1, text: doc } });
  const mirror = TextDocument.create(URI, "sparkdown", 1, doc);
  const announced: { version: number; text: string }[] = [];
  const extension = [
    versioning(1),
    EditorState.transactionExtender.of((tr) => {
      if (tr.docChanged) {
        const version = getDocumentVersion(tr.startState) + 1;
        const contentChanges = convertToChangeEvents(tr.startState.doc, tr.changes);
        registry.update({ textDocument: { uri: URI, version }, contentChanges });
        TextDocument.update(mirror, contentChanges, version);
        announced.push({ version, text: tr.newDoc.toString() });
      }
      return null;
    }),
  ];
  return { extension, announced, serverTexts: () => [registry.get(URI)?.getText(), mirror.getText()] };
}

const infoOf = (option: Completion) => {
  if (typeof option.info !== "function") throw new Error("the option has no info");
  return option.info(option) as HTMLElement;
};

describe("completions that carry types in the web editor (I-596)", () => {
  test("a method accepted after a dot is one change, which the preview hears of as accepted and undo takes back", async () => {
    const events: CompletionPreviewEvent[] = [];
    const edits: Transaction[] = [];
    const view = editing("s.su", [METHOD], [
      history(),
      autocompletion({ override: [serverCompletionSource], interactionDelay: 0 }),
      completionPreview((event) => events.push(event)),
      EditorView.updateListener.of(({ transactions }) => edits.push(...transactions.filter(({ docChanged }) => docChanged))),
    ]);
    startCompletion(view);
    await vi.waitFor(() => expect(currentCompletions(view.state)).toHaveLength(1));
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("s:sub()");
    expect(view.state.selection.main.head).toBe(6);
    expect(edits).toHaveLength(1);
    expect(edits[0]!.isUserEvent("input.complete")).toBe(true);
    expect(events.at(-1)).toMatchObject({ state: "close", accepted: edits[0] });
    undo(view);
    expect(view.state.doc.toString()).toBe("s.su");
  });

  test.each<[string, lsp.CompletionItem, string]>([
    ["a method", METHOD, "s:sub()"],
    ["a method with a place to fill in", { ...METHOD, textEdit: { range: range(2, 4), newText: "sub(${1:i})$0" } }, "s:sub(i)"],
    ["a plain name", { label: "sub", textEdit: { range: range(2, 4), newText: "sub" }, additionalTextEdits: METHOD.additionalTextEdits }, "s:sub"],
    ["an edit of another length", { ...METHOD, additionalTextEdits: [{ range: range(0, 1), newText: "word" }] }, "word.sub()"],
  ])("choosing %s announces one change, and the server's text is the editor's", async (_name, item, expected) => {
    const { extension, announced, serverTexts } = announcing("s.su");
    const view = editing("s.su", [item], [extension, autocompletion({ override: [serverCompletionSource], interactionDelay: 0 })]);
    startCompletion(view);
    await vi.waitFor(() => expect(currentCompletions(view.state)).toHaveLength(1));
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(expected);
    expect(announced).toEqual([{ version: 2, text: expected }]);
    expect(serverTexts()).toEqual([expected, expected]);
    view.dispatch({ changes: { from: 0, insert: "-" } });
    expect(serverTexts()).toEqual([`-${expected}`, `-${expected}`]);
  });

  test("a plain name accepted with an edit of another length keeps the cursor after the name", async () => {
    const { view, result, option } = await offered("s.su", [
      { label: "sub", textEdit: { range: range(2, 4), newText: "sub" }, additionalTextEdits: [{ range: range(0, 1), newText: "word" }] },
    ]);
    if (typeof option.apply !== "function") throw new Error("the option has no apply function");
    option.apply(view, option, result.from, 4);
    expect(view.state.doc.toString()).toBe("word.sub");
    expect(view.state.selection.main.head).toBe(8);
  });

  test("the panel beside the list shows the whole type, above the documentation when there is some", async () => {
    const detail = "(name: string, times: number) -> ()";
    const { option } = await offered("g", [{ label: "greet", detail }]);
    expect(infoOf(option).textContent).toBe(detail);
    const documented = await offered("g", [{ label: "greet", detail, documentation: "Says hello." }]);
    expect([...infoOf(documented.option).children].map(({ textContent }) => textContent)).toEqual([detail, "Says hello."]);
  });

  test("accepting a method after a dot writes the colon as well", async () => {
    const { view, result, option } = await offered("s.su", [METHOD]);
    if (typeof option.apply !== "function") throw new Error("the option has no apply function");
    option.apply(view, option, result.from, 4);
    expect(view.state.doc.toString()).toBe("s:sub()");
    expect(view.state.selection.main.head).toBe(6);
  });

  test("the preview of that method shows the colon as well", async () => {
    const { view, option } = await offered("s.su", [METHOD]);
    const changes = completionChanges(view.state, option)!;
    expect(changes.apply(view.state.doc).toString()).toBe("s:sub()");
  });

  test("a quoted value is found by the text inside its quotes", async () => {
    const { option } = await offered("f(c", [
      { label: '"cat"', filterText: "cat", textEdit: { range: range(2, 3), newText: '"cat"' } },
    ]);
    expect(option.label).toBe("cat");
    expect(option.displayLabel).toBe('"cat"');
  });

  test("an empty quoted value shows its quotes", async () => {
    const { option } = await offered("f(", [{ label: '""', filterText: "", textEdit: { range: range(2, 2), newText: '""' } }]);
    expect(option.displayLabel ?? option.label).toBe('""');
  });

  test("a list that is not complete is asked for again at the next letter", async () => {
    const items = [{ label: "name" }];
    expect((await offered("n", { isIncomplete: true, items })).result.validFor).toBeUndefined();
    expect((await offered("n", { isIncomplete: false, items })).result.validFor).toBeDefined();
  });
});

describe("asking again once the types are checked (I-596)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  });

  const EMPTY: lsp.CompletionList = { isIncomplete: true, items: [] };
  const LISTED: lsp.CompletionList = { isIncomplete: true, items: [{ label: "first" }, { label: "second" }] };

  function typing(...answers: (lsp.CompletionList | Promise<lsp.CompletionList>)[]) {
    const view = editing("s", EMPTY, serverCompletions({ override: true }).editorExtension);
    const asked: lsp.CompletionContext[] = [];
    const { client, ...plugin } = LSPPlugin.get(view) as any;
    vi.spyOn(LSPPlugin, "get").mockReturnValue({
      ...plugin,
      client: {
        ...client,
        request: async (_method: string, { context }: lsp.CompletionParams) => {
          asked.push(context!);
          return answers[asked.length - 1] ?? EMPTY;
        },
      },
    });
    view.focus();
    expect(view.hasFocus).toBe(true);
    view.dispatch({ changes: { from: 1, insert: "." }, selection: { anchor: 2 }, userEvent: "input.type" });
    const checked = () =>
      serverCompletions().notificationListeners?.["$/sparkdown/didCheckTypes"]?.(
        { workspace: { getFile: () => ({ getView: () => view }) } } as any,
        { uri: URI },
        "serverToClient",
      );
    const labels = () => currentCompletions(view.state).map(({ label }) => label);
    const settled = () => vi.waitFor(() => expect(completionStatus(view.state)).not.toBe("pending"));
    return { view, asked, checked, labels, settled };
  }

  const rest = () => vi.advanceTimersByTimeAsync(1_000);

  test("an empty answer without types is asked for once more, as the same request, and its list opens", async () => {
    const { asked, checked, labels, settled } = typing(EMPTY, LISTED);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    await settled();
    expect(labels()).toEqual([]);
    checked();
    await vi.waitFor(() => expect(labels()).toEqual(["first", "second"]));
    expect(asked).toEqual([{ triggerKind: 2, triggerCharacter: "." }, { triggerKind: 2, triggerCharacter: "." }]);
  });

  test("it is asked for once: a second empty answer asks no more and shows no notice", async () => {
    const { view, asked, checked, settled } = typing(EMPTY, EMPTY, LISTED);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    await settled();
    checked();
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    await settled();
    checked();
    await rest();
    expect(asked).toHaveLength(2);
    expect(view.dom.querySelector(".cm-tooltip")).toBeNull();
  });

  test("an open list stays as it is", async () => {
    const { asked, checked, labels } = typing(LISTED, { isIncomplete: false, items: [{ label: "third" }] });
    await vi.waitFor(() => expect(labels()).toEqual(["first", "second"]));
    checked();
    await rest();
    expect(asked).toHaveLength(1);
    expect(labels()).toEqual(["first", "second"]);
  });

  test.each<[string, (view: EditorView) => void]>([
    ["the text changed", (view) => view.dispatch({ changes: { from: 0, insert: "a" } })],
    ["the cursor moved", (view) => view.dispatch({ selection: { anchor: 0 } })],
    ["the editor lost the focus", (view) => view.contentDOM.blur()],
  ])("nothing is asked when %s", async (_name, act) => {
    const { view, asked, checked, settled } = typing(EMPTY, LISTED);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    await settled();
    act(view);
    checked();
    await rest();
    expect(asked).toHaveLength(1);
  });

  test("an answer that was given up, and comes late, does not stand in for the newer empty one", async () => {
    let answerFirst!: (answer: lsp.CompletionList) => void;
    const first = new Promise<lsp.CompletionList>((resolve) => (answerFirst = resolve));
    const { view, asked, checked, labels, settled } = typing(first, EMPTY, LISTED);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    view.dispatch({ selection: { anchor: 0 } });
    view.dispatch({ changes: { from: 0, insert: "." }, selection: { anchor: 1 }, userEvent: "input.type" });
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    await settled();
    answerFirst(EMPTY);
    await rest();
    checked();
    await vi.waitFor(() => expect(labels()).toEqual(["first", "second"]));
    expect(asked).toHaveLength(3);
  });

  test.each<[string, (view: EditorView) => void]>([
    ["the text has changed", (view) => view.dispatch({ changes: { from: 0, insert: "a" } })],
    ["the cursor has moved", (view) => view.dispatch({ selection: { anchor: 0 } })],
  ])("nor does an answer that nobody gave up but that comes after %s", async (_name, act) => {
    let answerFirst!: (answer: lsp.CompletionList) => void;
    const first = new Promise<lsp.CompletionList>((resolve) => (answerFirst = resolve));
    const { view, asked, checked, labels } = typing(EMPTY);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    const { client } = LSPPlugin.get(view) as any;
    const ask = (answer: lsp.CompletionList | Promise<lsp.CompletionList>) => {
      client.request = async () => answer;
      return serverCompletionSource(new CompletionContext(view.state, view.state.selection.main.head, false, view));
    };
    const late = ask(first);
    act(view);
    await ask(EMPTY);
    answerFirst(EMPTY);
    await late;
    client.request = async () => LISTED;
    checked();
    await vi.waitFor(() => expect(labels()).toEqual(["first", "second"]));
  });
});
