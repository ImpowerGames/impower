import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, test, vi } from "vitest";
import type * as lsp from "vscode-languageserver-protocol";
import { completionChanges, serverCompletionSource } from "../src/completion";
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

async function offered(doc: string, response: lsp.CompletionItem[] | lsp.CompletionList) {
  const pos = doc.length;
  const view = new EditorView({
    state: EditorState.create({ doc, selection: { anchor: pos } }),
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
  } as any);
  const result = (await serverCompletionSource(new CompletionContext(view.state, pos, true, view))) as CompletionResult;
  return { view, result, option: result.options[0]! };
}

const METHOD: lsp.CompletionItem = {
  label: "sub",
  textEdit: { range: range(2, 4), newText: "sub($0)" },
  insertTextFormat: 2,
  additionalTextEdits: [{ range: range(1, 2), newText: ":" }],
};

describe("completions that carry types in the web editor (I-596)", () => {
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

  test("a list that is not complete is asked for again at the next letter", async () => {
    const items = [{ label: "name" }];
    expect((await offered("n", { isIncomplete: true, items })).result.validFor).toBeUndefined();
    expect((await offered("n", { isIncomplete: false, items })).result.validFor).toBeDefined();
  });
});
