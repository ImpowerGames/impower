import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LSPClient,
  serverAutoSync,
  serverCodeLenses,
  serverColorDecorations,
  serverDocumentLinks,
  serverDocumentSymbols,
  serverFolding,
  serverSemanticHighlighting,
} from "../src";

const URI = "file:///main.sd";

const PROVIDERS = [
  "textDocument/foldingRange",
  "textDocument/documentColor",
  "textDocument/documentLink",
  "textDocument/codeLens",
  "textDocument/documentSymbol",
  "textDocument/semanticTokens/full",
] as const;

interface PendingRequest {
  id: string;
  method: string;
  params: any;
}

class StandInServer {
  handler?: (value: object) => void;
  sent: PendingRequest[] = [];

  send(message: string) {
    const m = JSON.parse(message);
    if ("id" in m && "method" in m) {
      this.sent.push(m);
      const result =
        m.method === "textDocument/semanticTokens/full" ? { data: [] } : [];
      queueMicrotask(() => {
        this.handler?.({ jsonrpc: "2.0", id: m.id, result });
      });
    }
  }

  subscribe(handler: (value: object) => void) {
    this.handler = handler;
  }

  unsubscribe() {}

  notify(method: string, params: unknown) {
    this.handler?.({ jsonrpc: "2.0", method, params });
  }

  requestFromServer(id: string, method: string, params: unknown = null) {
    this.handler?.({ jsonrpc: "2.0", id, method, params });
  }

  count(method: string) {
    return this.sent.filter((r) => r.method === method).length;
  }

  clear() {
    this.sent = [];
  }
}

const views: EditorView[] = [];
const clients: LSPClient[] = [];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  for (const client of clients.splice(0)) client.disconnect();
  vi.useRealTimers();
});

async function flushMicrotasks() {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

function mountEditor(server: StandInServer) {
  const client = new LSPClient({
    extensions: [
      serverFolding(),
      serverColorDecorations(),
      serverDocumentLinks(),
      serverCodeLenses(),
      serverDocumentSymbols(),
      serverSemanticHighlighting(),
      serverAutoSync({ delay: 0 }),
    ],
  }).connect(server, undefined, {
    capabilities: {
      textDocumentSync: 2,
      foldingRangeProvider: true,
      colorProvider: true,
      documentLinkProvider: {},
      codeLensProvider: {},
      documentSymbolProvider: true,
      semanticTokensProvider: {
        legend: { tokenTypes: [], tokenModifiers: [] },
        full: true,
      },
    },
  });
  clients.push(client);
  const view = new EditorView({
    state: EditorState.create({
      doc: "Hello world",
      extensions: [client.plugin({ uri: URI, version: 0 })],
    }),
    parent: document.body,
  });
  views.push(view);
  return { client, view };
}

describe("debounced background provider pulls during typing", () => {
  it("pulls immediately on open, holds off during a typing burst, and pulls once after typing pauses", async () => {
    const server = new StandInServer();
    const { view } = mountEditor(server);
    await flushMicrotasks();

    for (const method of PROVIDERS) {
      expect(server.count(method)).toBe(1);
    }

    server.clear();
    for (const ch of "vital") {
      view.dispatch({
        changes: { from: view.state.doc.length, insert: ch },
      });
      await flushMicrotasks();
      vi.advanceTimersByTime(20);
      await flushMicrotasks();
    }

    server.notify("textDocument/publishDiagnostics", {
      uri: URI,
      version: 5,
      diagnostics: [],
    });
    await flushMicrotasks();
    vi.advanceTimersByTime(100);
    await flushMicrotasks();

    for (const method of PROVIDERS) {
      expect(server.count(method)).toBe(0);
    }

    vi.advanceTimersByTime(200);
    await flushMicrotasks();

    for (const method of PROVIDERS) {
      expect(server.count(method)).toBe(1);
    }
  });

  it("cancels pending debounced pulls when the document closes", async () => {
    const server = new StandInServer();
    const { view } = mountEditor(server);
    await flushMicrotasks();
    server.clear();

    view.dispatch({ changes: { from: 0, insert: "x" } });
    await flushMicrotasks();
    view.destroy();
    views.pop();

    vi.advanceTimersByTime(500);
    await flushMicrotasks();

    for (const method of PROVIDERS) {
      expect(server.count(method)).toBe(0);
    }
  });

  it("runs server-initiated refresh immediately without a duplicate debounced pull", async () => {
    const server = new StandInServer();
    const { view } = mountEditor(server);
    await flushMicrotasks();
    server.clear();

    view.dispatch({ changes: { from: 0, insert: "x" } });
    await flushMicrotasks();
    vi.advanceTimersByTime(50);

    server.requestFromServer("r1", "workspace/foldingRange/refresh");
    server.requestFromServer("r2", "workspace/semanticTokens/refresh");
    await flushMicrotasks();

    expect(server.count("textDocument/foldingRange")).toBe(1);
    expect(server.count("textDocument/semanticTokens/full")).toBe(1);

    vi.advanceTimersByTime(500);
    await flushMicrotasks();

    expect(server.count("textDocument/foldingRange")).toBe(1);
    expect(server.count("textDocument/semanticTokens/full")).toBe(1);
  });
});
