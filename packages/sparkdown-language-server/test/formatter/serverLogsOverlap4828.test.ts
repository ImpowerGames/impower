import { afterEach, expect, test, vi } from "vitest";
import { keptEdit, overlapDocument, overlappingMarks } from "./overlapHarness";

vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));

const server = vi.hoisted(() => ({
  handlers: {} as Record<string, (params: unknown) => unknown>,
}));

vi.mock("vscode-languageserver/browser", async (importOriginal) => {
  const connection: unknown = new Proxy(() => {}, {
    get: (_target, key) => {
      if (key === "then") return undefined;
      if (key === "workspace") return { getConfiguration: async () => ({}) };
      if (key === "languages") return { semanticTokens: { on: () => {}, onRange: () => {} } };
      return (handler: unknown) => {
        if (typeof handler === "function") server.handlers[String(key)] = handler as (params: unknown) => unknown;
        return connection;
      };
    },
  });
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    BrowserMessageReader: class {},
    BrowserMessageWriter: class {},
    createConnection: () => connection,
  };
});

vi.mock("../../src/classes/SparkdownLanguageServerWorkspace", () => ({
  SparkdownLanguageServerWorkspace: class {
    listen = () => ({ dispose: () => {} });
    loadConfiguration = () => {};
    document = () => overlapDocument;
    tree = () => undefined;
    formattingAnnotator = () => overlappingMarks();
    formatDirtyRange = () => undefined;
    markFormatted = () => {};
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test.each([
  ["onDocumentFormatting", {}],
  ["onDocumentRangeFormatting", { range: overlapDocument.range(0, overlapDocument.length) }],
  ["onDocumentOnTypeFormatting", { position: overlapDocument.positionAt(overlapDocument.length) }],
])("%s logs an unsettled overlap and returns the other edits", async (request, params) => {
  vi.stubGlobal("self", globalThis);
  await import("../../src/sparkdown-language-server");
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const edits = await server.handlers[request]!({
    textDocument: { uri: overlapDocument.uri },
    options: { tabSize: 2, insertSpaces: true },
    ...params,
  });
  expect(edits).toEqual([expect.objectContaining(keptEdit)]);
  expect(logged).toHaveBeenCalledOnce();
  expect(logged.mock.calls[0]!.join(" ")).toContain("overlaps with");
}, 300_000);
