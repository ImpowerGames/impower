import {
  acceptCompletion,
  autocompletion,
  CompletionContext,
  currentCompletions,
  startCompletion,
  type Completion,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { history, undo } from "@codemirror/commands";
import { EditorState, type Extension, type Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, test, vi } from "vitest";
import type * as lsp from "vscode-languageserver-protocol";
import { completionChanges, completionPreview, serverCompletionSource, type CompletionPreviewEvent } from "../src/completion";
import { LSPPlugin } from "../src/plugin";

const views: EditorView[] = [];

afterEach(() => {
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
