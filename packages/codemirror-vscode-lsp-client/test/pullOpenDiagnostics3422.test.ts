import { describe, expect, it, vi } from "vitest";
import type { LSPClient } from "../src/client";
import { serverDiagnostics, updateDocumentDiagnostics } from "../src/diagnostics";

const fakeClient = (uris: string[], openUri: string | null) => {
  const files = uris.map((uri) => ({
    uri,
    version: 1,
    getView: () => (uri === openUri ? ({ plugin: () => null } as never) : null),
  }));
  const request = vi.fn(async () => ({ kind: "full", items: [] }));
  const client = {
    request,
    workspace: {
      files,
      getFile: (uri: string) => files.find((f) => f.uri === uri) ?? null,
    },
  } as unknown as LSPClient;
  return { client, request };
};

const pulledUris = (request: ReturnType<typeof vi.fn>) =>
  request.mock.calls
    .filter(([method]) => method === "textDocument/diagnostic")
    .map(([, params]) => (params as { textDocument: { uri: string } }).textDocument.uri);

describe("diagnostic pulls for files without an editor view", () => {
  it("pulls only the file with a view when the server asks for a refresh", async () => {
    const uris = ["file:///a.sd", "file:///b.sd", "file:///c.sd", "file:///d.sd"];
    const { client, request } = fakeClient(uris, "file:///c.sd");
    const refresh = serverDiagnostics().requestHandlers!["workspace/diagnostic/refresh"]!;
    refresh(client, null as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pulledUris(request)).toEqual(["file:///c.sd"]);
  });

  it("sends no request for a file without a view", async () => {
    const { client, request } = fakeClient(["file:///a.sd"], null);
    await updateDocumentDiagnostics(client, "file:///a.sd");
    expect(request).not.toHaveBeenCalled();
  });

  it("still pulls when a file is opened", async () => {
    const { client, request } = fakeClient(["file:///a.sd"], "file:///a.sd");
    const didOpen = serverDiagnostics().notificationListeners!["textDocument/didOpen"]!;
    didOpen(client, { textDocument: { uri: "file:///a.sd" } } as never, "clientToServer");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pulledUris(request)).toEqual(["file:///a.sd"]);
  });
});
