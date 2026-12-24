import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const MAIN = "file:///project/main.sd";
const BOOM = "file:///project/boom.luau";
const TEXT = 'local z = 1\nerror("boom")\n';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a run file whose code raises while the declarations run (I-3890)", () => {
  it("shows the error on its line while the file is open and after it closes", async () => {
    vi.stubGlobal("self", globalThis);
    const workspace = new TestWorkspace(silentConnection);
    const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
    const files = [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text: "run boom\n", version: 1, languageId: "sparkdown" },
      { uri: BOOM, type: "script", name: "boom", ext: "luau", text: TEXT, version: 1, languageId: "sparkdown-luau" },
    ];
    await quietly(() => workspace.loadCompiler({ files, workspace: "file:///project" } as never));
    Object.assign(workspace as any, { _scriptFilePattern: /\.sd$/ });
    for (const file of files) (workspace as any)._watchedFiles.set(file.uri, file);
    const raisedOn = () =>
      sent.mock.calls
        .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as { uri: string }).uri === BOOM)
        .map(([, params]) => (params as { diagnostics: { message: string; range: { start: { line: number } } }[] }).diagnostics)
        .at(-1)
        ?.filter((d) => d.message === "The compile stopped at this line, so no program was made: boom")
        .map((d) => d.range.start.line);
    const owner = () => (workspace as any)._lastPublishedDiagnostics.get(BOOM)?.owner;

    await quietly(() => workspace.openTextDocument({ textDocument: { uri: BOOM, languageId: "sparkdown-luau", version: 1, text: TEXT } }));
    await vi.waitFor(() => expect(owner()).toBe("luau-document"), { timeout: 60_000 });
    await quietly(() => workspace.compile(MAIN, true));
    expect(raisedOn()).toEqual([1]);

    const start = { line: 0, character: 0 };
    await quietly(() =>
      workspace.changeTextDocument({
        textDocument: { uri: BOOM, version: 2 },
        contentChanges: [{ range: { start, end: start }, text: "\n" }],
      }),
    );
    await vi.waitFor(() => expect(raisedOn()).toEqual([2]), { timeout: 60_000 });

    await workspace.closeTextDocument({ textDocument: { uri: BOOM } });
    expect(raisedOn()).toEqual([2]);
    expect(owner()).toBe(MAIN);
  }, 300_000);
});
