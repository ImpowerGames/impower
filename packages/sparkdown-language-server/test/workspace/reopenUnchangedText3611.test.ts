import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const MAIN = "file:///project/main.sd";

type Published = { uri: string; version?: number; diagnostics: { message: unknown }[] };

const messageOf = (message: unknown) => (typeof message === "string" ? message : (message as { value: string }).value);

const TEXT = "scene start\n  Hello.\n  [[show missing_a]]\nend\n";

async function start() {
  vi.stubGlobal("self", globalThis);
  const workspace = new TestWorkspace(silentConnection);
  const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
  vi.spyOn(workspace as any, "requestRefresh").mockImplementation(() => undefined);
  const files = [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: TEXT, version: 1, languageId: "sparkdown" }];
  await quietly(() => workspace.loadCompiler({ files, workspace: "file:///project" } as never));
  Object.assign(workspace as any, { _scriptFilePattern: /\.sd$/ });
  for (const file of files) (workspace as any)._watchedFiles.set(file.uri, file);
  const latest = () =>
    sent.mock.calls
      .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as Published).uri === MAIN)
      .map(([, params]) => params as Published)
      .at(-1);
  const open = (version: number, text: string) =>
    quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version, text } }));
  const close = () => quietly(() => workspace.closeTextDocument({ textDocument: { uri: MAIN } }));
  await open(1, TEXT);
  await vi.waitFor(() => expect(latest()?.version).toBe(1), { timeout: 20_000 });
  const registry = (workspace as any)._documents;
  const parse = vi.spyOn(registry.parserFor(MAIN), "parse");
  return { workspace, registry, parse, latest, open, close };
}

const shows = (published: Published | undefined, pattern: RegExp) =>
  (published?.diagnostics ?? []).some((d) => pattern.test(messageOf(d.message)));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("reopening a script in the language server (#3611)", () => {
  it("keeps the parse of a script reopened with the text it already holds", async () => {
    const { registry, parse, latest, open, close } = await start();
    const tree = registry.tree(MAIN);
    await close();
    parse.mockClear();

    await open(5, TEXT.replace(/\n/g, "\r\n"));

    expect(parse).not.toHaveBeenCalled();
    expect(registry.get(MAIN)?.version).toBe(5);
    expect(registry.tree(MAIN)).toBe(tree);
    await vi.waitFor(() => expect(latest()?.version).toBe(5), { timeout: 20_000 });
    expect(shows(latest(), /missing_a/)).toBe(true);
  }, 60_000);

  it("parses a script reopened with other text and publishes that text's diagnostics", async () => {
    const { registry, parse, latest, open, close } = await start();
    const tree = registry.tree(MAIN);
    await close();
    parse.mockClear();
    const changed = TEXT.replace("missing_a", "missing_b");

    await open(2, changed);

    expect(parse).toHaveBeenCalled();
    expect(registry.tree(MAIN)).not.toBe(tree);
    expect(registry.get(MAIN)?.getText()).toBe(changed);
    await vi.waitFor(() => expect(latest()?.version).toBe(2), { timeout: 20_000 });
    await vi.waitFor(() => expect(shows(latest(), /missing_b/)).toBe(true), { timeout: 20_000 });
    expect(shows(latest(), /missing_a/)).toBe(false);
  }, 60_000);
});
