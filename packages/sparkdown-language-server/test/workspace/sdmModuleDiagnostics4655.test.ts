import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const MAIN = "file:///project/main.sd";
const STORY = "scene start\n  Hello there.\nend\n";
const TOOLS = "function greet()\n  return missing_name\nend\nHello there.\n";
const LIMIT = 300_000;
const WAIT = { timeout: 60_000, interval: 20 };

beforeEach(() => {
  vi.stubGlobal("self", globalThis);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function diagnosticsOf(tools: string) {
  const workspace = new TestWorkspace(silentConnection);
  const target = workspace as any;
  const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
  const files = Object.entries({ [MAIN]: STORY, [tools]: TOOLS }).map(([uri, text]) => {
    const [, name = "", ext = ""] = /([^/]+)\.(\w+)$/.exec(uri)!;
    return { uri, type: "script", name, ext, text, version: 1, languageId: ext === "sd" ? "sparkdown" : "sparkdown-luau" };
  });
  target.loadFile = async ({ uri }: { uri: string }) => files.find((file) => file.uri === uri);
  workspace.loadConfiguration({ scriptFiles: "**/*.{sd,sdm,luau}" });
  workspace.loadDocuments({ files: files.map((file) => ({ ...file })) });
  await quietly(() => workspace.loadCompiler({ files, workspace: "file:///project" } as never));
  for (const file of files) target._watchedFiles.set(file.uri, file);
  target.markProjectLoaded();
  for (const { uri, languageId, text } of files) {
    await quietly(() => workspace.openTextDocument({ textDocument: { uri, languageId, version: 1, text } }));
  }
  const published = () =>
    sent.mock.calls
      .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as { uri: string }).uri === tools)
      .map(([, params]) => (params as { diagnostics: { range: unknown; message: string }[] }).diagnostics);
  await quietly(() => vi.waitFor(() => expect(published().at(-1)?.length).toBeGreaterThan(0), WAIT));
  return published()
    .at(-1)!
    .map(({ range, message }) => ({ range, message }));
}

describe("an open .sdm file (I-4655)", () => {
  it("gets the messages the same file gets under .luau", async () => {
    const shown = await diagnosticsOf("file:///project/tools.sdm");
    expect(shown).toContainEqual({
      range: { start: { line: 0, character: 9 }, end: { line: 0, character: 14 } },
      message: "Function 'greet' is never used; prefix with '_' to silence",
    });
    expect(shown.some(({ range }) => (range as { start: { line: number } }).start.line === 3)).toBe(true);
    expect(shown).toEqual(await diagnosticsOf("file:///project/tools.luau"));
  }, LIMIT);
});
