import { acceptCompletion, autocompletion, completionStatus, startCompletion, type CompletionContext } from "@codemirror/autocomplete";
import { EditorState, type Transaction, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { versioning } from "@impower/codemirror-vscode-lsp-client/src";
import { getValidFor, serverCompletionOption } from "@impower/codemirror-vscode-lsp-client/src/completion";
import { LoadEditorMessage } from "@impower/spark-editor-protocol/src/protocols/editor/LoadEditorMessage";
import { MessageProtocol } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { DidChangeTextDocumentMessage, type DidChangeTextDocumentParams } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as lsp from "vscode-languageserver-protocol";
import { ALL_ON_APPEARANCE } from "./fixtures/scriptAppearance";

const PLAIN_TEXT = 1;
const SNIPPET = 2;
const DOC = "  [[mia_]]";
const CARET = "  [[mia_".length;
const validFor = getValidFor(["[", ":", " ", "."]);

type Config = { transactionExtender: (tr: Transaction) => Pick<TransactionSpec, "effects" | "annotations"> | null };

const offered: { item: lsp.CompletionItem } = { item: { label: "mia_sad" } };
const views: EditorView[] = [];
const hosts: HTMLElement[] = [];

vi.mock("../src/modules/script-editor/utils/createEditorView", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    default: (parent: HTMLElement, config: Config) => {
      const source = (context: CompletionContext) => ({
        from: context.matchBefore(validFor)?.from ?? context.pos,
        validFor,
        options: [serverCompletionOption(offered.item, 0, undefined, validFor)],
      });
      const view = new EditorView({
        state: EditorState.create({
          doc: DOC,
          selection: { anchor: CARET },
          extensions: [
            versioning(0),
            autocompletion({ override: [source], interactionDelay: 0 }),
            EditorState.transactionExtender.of((tr) => config.transactionExtender(tr)),
          ],
        }),
        parent,
      });
      views.push(view);
      return [view, { dispose: () => {} }];
    },
  };
});

const { ScriptEditorController } = await import("../src/modules/script-editor/ScriptEditorController");

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
}

const open = async () => {
  const host = document.body.appendChild(document.createElement("div"));
  hosts.push(host);
  const part = () => host.appendChild(document.createElement("div"));
  const controller = new ScriptEditorController(
    host,
    { editor: part(), loading: part(), placeholder: part(), main: part() },
    { appearance: ALL_ON_APPEARANCE } as never,
  );
  const changes: DidChangeTextDocumentParams[] = [];
  host.addEventListener(MessageProtocol.event, (e) => {
    const message = (e as CustomEvent).detail;
    if (DidChangeTextDocumentMessage.type.isNotification(message)) changes.push(message.params);
  });
  const load = LoadEditorMessage.type.request({
    textDocument: { uri: "file:///main.sd", languageId: "sparkdown", version: 0, text: DOC },
    languageServerInitializeParams: {} as never,
    languageServerInitializeResult: {} as never,
  });
  await controller["handleLoadEditor"](load as never);
  return { view: views.at(-1)!, changes };
};

afterEach(() => {
  views.splice(0).forEach((view) => view.destroy());
  hosts.splice(0).forEach((host) => host.remove());
});

describe("an edit the script editor announces (I-3550)", () => {
  it.each([
    ["plain text", { label: "mia_sad", insertTextFormat: PLAIN_TEXT }],
    ["a snippet", { label: "mia_sad", insertText: "mia_${1:sad}", insertTextFormat: SNIPPET }],
  ] as [string, lsp.CompletionItem][])("is marked as accepting a suggestion that inserts %s", async (_name, item) => {
    offered.item = item;
    const { view, changes } = await open();
    startCompletion(view);
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("  [[mia_sad]]");
    expect(changes.map((c) => c.acceptsCompletion)).toEqual([true]);
  });

  it.each(["input.paste", "input.type", "input.type.compose", "input.drop", "delete.backward", "undo", undefined])(
    "carries no mark when its event is %s, whatever text it inserts",
    async (userEvent) => {
      const { view, changes } = await open();
      view.dispatch({ changes: { from: CARET, insert: "sad" }, selection: { anchor: CARET + 3 }, userEvent });
      expect(view.state.doc.toString()).toBe("  [[mia_sad]]");
      expect(changes).toHaveLength(1);
      expect(changes[0]).not.toHaveProperty("acceptsCompletion");
    },
  );
});
