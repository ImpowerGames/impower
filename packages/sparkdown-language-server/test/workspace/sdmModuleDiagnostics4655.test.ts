import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const MAIN = "file:///project/main.sd";
const STORY = "scene start\n  run tools\n  Hello there.\nend\n";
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
    const read = ext !== "luau";
    return {
      uri,
      type: read ? "script" : "",
      name,
      ext,
      text,
      version: read ? 1 : null,
      languageId: read ? (ext === "sd" ? "sparkdown" : "sparkdown-luau") : null,
    };
  });
  target.loadFile = async ({ uri }: { uri: string }) => files.find((file) => file.uri === uri);
  workspace.loadConfiguration({ scriptFiles: "**/*.{sd,sdm}" });
  workspace.loadDocuments({ files: files.map((file) => ({ ...file })) });
  await quietly(() => workspace.loadCompiler({ files, workspace: "file:///project" } as never));
  for (const file of files) target._watchedFiles.set(file.uri, file);
  target.markProjectLoaded();
  for (const { uri, languageId, text } of files) {
    if (!languageId) continue;
    await quietly(() => workspace.openTextDocument({ textDocument: { uri, languageId, version: 1, text } }));
  }
  type Published = { uri: string; diagnostics: { range: unknown; message: string; code?: unknown }[] };
  const publishedFor = (uri: string) =>
    sent.mock.calls
      .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as Published).uri === uri)
      .map(([, params]) => (params as Published).diagnostics);
  const reporting = tools.endsWith(".luau") ? MAIN : tools;
  await quietly(() => workspace.compile(MAIN, true));
  await quietly(() => vi.waitFor(() => expect(publishedFor(reporting).at(-1)?.length).toBeGreaterThan(0), WAIT));
  return {
    main: publishedFor(MAIN).at(-1) ?? [],
    tools: publishedFor(tools),
    scripts: Object.keys(workspace.program(MAIN)?.scripts ?? {}),
  };
}

describe("an open .sdm file (I-4655)", () => {
  it("gets the messages of its own code, and the script that runs it gets none", async () => {
    const { main, tools, scripts } = await diagnosticsOf("file:///project/tools.sdm");
    expect(tools.at(-1)!.some(({ range }) => (range as { start: { line: number } }).start.line === 3)).toBe(true);
    expect(main).toEqual([]);
    expect(scripts).toContain("file:///project/tools.sdm");
  }, LIMIT);
});

describe("a .luau file in the workspace (I-4657)", () => {
  it("is not compiled and gets no messages, and the line that runs it says so", async () => {
    const { main, tools, scripts } = await diagnosticsOf("file:///project/tools.luau");
    expect(main).toMatchObject([
      {
        code: "unread-luau-file",
        range: { start: { line: 1, character: 6 }, end: { line: 1, character: 11 } },
      },
    ]);
    expect(tools.flat()).toEqual([]);
    expect(scripts).not.toContain("file:///project/tools.luau");
  }, LIMIT);
});
