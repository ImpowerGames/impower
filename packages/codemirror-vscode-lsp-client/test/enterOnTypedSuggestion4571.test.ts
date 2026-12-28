import { completionStatus, currentCompletions, selectedCompletion } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type * as lsp from "vscode-languageserver-protocol";
import { LSPClient } from "../src/client";
import { serverCompletions } from "../src/completion";
import { editorShortcuts } from "../src/shortcuts";

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
}

type Answer = lsp.CompletionList | lsp.CompletionItem[];

const views: EditorView[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
});

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(1_000);

function editing(doc: string, answer: (line: string) => Answer, after = "") {
  let handler: ((value: object) => void) | undefined;
  let view: EditorView;
  const client = new LSPClient({ extensions: [serverCompletions({ override: true })] }).connect(
    {
      send(message: string) {
        const { id, method, params } = JSON.parse(message);
        if (id === undefined || !method) return;
        const lineBeforeCaret = () => {
          const { line, character } = (params as lsp.CompletionParams).position;
          return view.state.doc.line(line + 1).text.slice(0, character);
        };
        const result = method === "textDocument/completion" ? answer(lineBeforeCaret()) : null;
        queueMicrotask(() => handler?.({ jsonrpc: "2.0", id, result }));
      },
      subscribe: (listener: (value: object) => void) => (handler = listener),
      unsubscribe: () => {},
    } as never,
    undefined,
    { capabilities: { textDocumentSync: 2, completionProvider: { triggerCharacters: [".", " "] } } },
  );
  view = new EditorView({
    state: EditorState.create({
      doc: doc + after,
      selection: { anchor: doc.length },
      extensions: [editorShortcuts(), client.plugin({ uri: "file:///main.sd", version: 0 })],
    }),
    parent: document.body.appendChild(document.createElement("div")),
  });
  views.push(view);
  view.focus();

  const type = async (text: string) => {
    for (const letter of text) {
      view.dispatch({
        ...view.state.replaceSelection(letter),
        userEvent: "input.type",
      });
      await settle();
    }
  };
  const press = async (key: string, init: KeyboardEventInit = {}) => {
    view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true, ...init }));
    await settle();
  };
  return {
    type,
    press,
    askForList: () => press(" ", { code: "Space", ctrlKey: true }),
    text: () => view.state.doc.toString(),
    listed: () => currentCompletions(view.state).map(({ label }) => label),
    highlighted: () => selectedCompletion(view.state)?.label,
    status: () => completionStatus(view.state),
    saysNewLine: () => !!view.dom.querySelector(".cm-tooltip-autocomplete")?.classList.contains("cm-suggestion-typed"),
  };
}

const keywords =
  (...labels: string[]) =>
  (): Answer =>
    labels.map((label) => ({ label, kind: 14 }));

describe("Enter on an open suggestion list (I-4571)", () => {
  test.each([
    ["end", "", ["end"]],
    ["then", "if x ", ["then"]],
    ["else", "", ["else", "elseif"]],
  ])("starts a new line on the first press after typing all of `%s`", async (word, before, labels) => {
    const editor = editing(before, keywords(...labels));
    await editor.type(word);
    expect(editor.listed()).toEqual(labels);
    expect(editor.highlighted()).toBe(word);
    await editor.press("Enter");
    expect(editor.text()).toBe(`${before}${word}\n`);
    expect(editor.listed()).toEqual([]);
  });

  test("accepts a suggestion that completes a half-typed word", async () => {
    const editor = editing("", keywords("end"));
    await editor.type("en");
    expect(editor.saysNewLine()).toBe(false);
    await editor.press("Enter");
    expect(editor.text()).toBe("end");
  });

  test("accepts another entry the author moved to", async () => {
    const editor = editing("", keywords("else", "elseif"));
    await editor.type("else");
    await editor.press("ArrowDown", { keyCode: 40 });
    expect(editor.highlighted()).toBe("elseif");
    expect(editor.saysNewLine()).toBe(false);
    await editor.press("Enter");
    expect(editor.text()).toBe("elseif");
  });

  test("leaves Tab accepting the word already typed", async () => {
    const editor = editing("", keywords("end"));
    await editor.type("end");
    await editor.press("Tab");
    expect(editor.text()).toBe("end");
    expect(editor.status()).toBeNull();
  });

  test("the list is marked while its highlighted entry is the word already typed", async () => {
    const editor = editing("", keywords("else", "elseif"));
    await editor.type("els");
    expect(editor.saysNewLine()).toBe(false);
    await editor.type("e");
    expect(editor.saysNewLine()).toBe(true);
    await editor.press("ArrowDown", { keyCode: 40 });
    expect(editor.saysNewLine()).toBe(false);
    await editor.press("ArrowUp", { keyCode: 38 });
    expect(editor.saysNewLine()).toBe(true);
  });

  test.each([
    ["Enter", "pi\nx"],
    ["Tab", "pi"],
  ])("compares the text up to the caret, as VS Code does, when the entry also replaces the letter after it: %s", async (key, expected) => {
    const editor = editing(
      "",
      (line) => [
        { label: "pi", textEdit: { range: { start: { line: 0, character: 0 }, end: { line: 0, character: line.length + 1 } }, newText: "pi" } },
      ],
      "x",
    );
    await editor.type("pi");
    expect(editor.text()).toBe("pix");
    expect(editor.highlighted()).toBe("pi");
    await editor.press(key);
    expect(editor.text()).toBe(expected);
  });

  test.each<[string, lsp.CompletionItem]>([
    ["a snippet", { label: "end", insertText: "end", insertTextFormat: 2 }],
    ["further edits", { label: "end", additionalTextEdits: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText: "-" }] }],
  ])("accepts an entry with %s", async (_name, item) => {
    const editor = editing("  ", () => [item]);
    await editor.type("end");
    expect(editor.highlighted()).toBe("end");
    await editor.press("Enter");
    expect(editor.text()).not.toContain("\n");
    expect(editor.status()).toBeNull();
  });
});

describe("Enter on a list the author asked for (I-4571)", () => {
  test("accepts the word already typed", async () => {
    const editor = editing("end", keywords("end"));
    await editor.askForList();
    expect(editor.highlighted()).toBe("end");
    expect(editor.saysNewLine()).toBe(false);
    await editor.press("Enter");
    expect(editor.text()).toBe("end");
    expect(editor.status()).toBeNull();
  });

  test.each([false, true])("accepts it when the word is finished after asking, in a list whose isIncomplete is %s", async (isIncomplete) => {
    const editor = editing("en", () => ({ isIncomplete, items: [{ label: "end" }] }));
    await editor.askForList();
    await editor.type("d");
    expect(editor.highlighted()).toBe("end");
    await editor.press("Enter");
    expect(editor.text()).toBe("end");
  });

  test("starts a new line when typing had already opened the list", async () => {
    const editor = editing("", keywords("end"));
    await editor.type("end");
    await editor.askForList();
    expect(editor.highlighted()).toBe("end");
    await editor.press("Enter");
    expect(editor.text()).toBe("end\n");
  });

  test("starts a new line in the next list, which typing a dot opens", async () => {
    const editor = editing("mat", (line) => [{ label: line.includes(".") ? "pi" : "math" }]);
    await editor.askForList();
    expect(editor.highlighted()).toBe("math");
    await editor.type("h.pi");
    expect(editor.highlighted()).toBe("pi");
    await editor.press("Enter");
    expect(editor.text()).toBe("math.pi\n");
  });

  test("starts a new line once that list was closed and typing opened another", async () => {
    const editor = editing("en", keywords("end"));
    await editor.askForList();
    await editor.press("Escape", { keyCode: 27 });
    expect(editor.status()).toBeNull();
    await editor.type("d");
    expect(editor.highlighted()).toBe("end");
    await editor.press("Enter");
    expect(editor.text()).toBe("end\n");
  });
});
