import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const MAIN = "file:///project/main.sd";
const TEXT = "scene start\n  Hello [[ here.\nend\n";
const SKIPS_IN_A_ROW = 2;

type Range = { start: { line: number; character: number }; end: { line: number; character: number } };
type Published = { uri: string; version?: number; diagnostics: { range: Range; message: unknown }[] };

const messageOf = (message: unknown) => (typeof message === "string" ? message : (message as { value: string }).value);
const UNCLOSED = /opens no directive/;

class HeldWorkspace extends TestWorkspace {
  held: Promise<void> | undefined;

  hold() {
    this.held = new Promise(() => undefined);
  }

  protected override async compileDocument(uri: string) {
    await this.held;
    return super.compileDocument(uri);
  }
}

async function start() {
  vi.stubGlobal("self", globalThis);
  const workspace = new HeldWorkspace(silentConnection);
  const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
  vi.spyOn(workspace as any, "requestRefresh").mockImplementation(() => undefined);
  const file = { uri: MAIN, type: "script", name: "main", ext: "sd", text: TEXT, version: 1, languageId: "sparkdown" };
  await quietly(() => workspace.loadCompiler({ files: [file], workspace: "file:///project" } as never));
  Object.assign(workspace as any, { _scriptFilePattern: /\.sd$/ });
  (workspace as any)._watchedFiles.set(MAIN, file);
  const published = (): Published[] =>
    sent.mock.calls
      .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as Published).uri === MAIN)
      .map(([, params]) => params as Published);
  const open = () =>
    quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: TEXT } }));
  await open();
  await vi.waitFor(() => expect(published().at(-1)?.version).toBe(1), { timeout: 20_000 });
  workspace.hold();
  const message = (version: number, typed = true) => ({
    jsonrpc: "2.0",
    method: "textDocument/didChange",
    params: {
      textDocument: { uri: MAIN, version },
      contentChanges: typed ? [{ range: { start: { line: 1, character: 2 }, end: { line: 1, character: 2 } }, text: "x" }] : [],
    },
  });
  const arrive = (version: number, typed = true) => (workspace as any).receiveMessage?.(message(version, typed));
  const handle = (version: number, typed = true) => quietly(() => workspace.changeTextDocument(message(version, typed).params));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
  const versionsSince = (count: number) => published().slice(count).map((p) => p.version);
  return { workspace, published, arrive, handle, settle, versionsSince, open };
}

const unclosedAt = (published: Published) =>
  published.diagnostics.filter((d) => UNCLOSED.test(messageOf(d.message))).map((d) => d.range.start.character);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a fast-tier publish for an outdated version is skipped when a newer key is waiting (I-3581)", () => {
  it("skips the publish of a version whose newer change has arrived but is not yet handled, and publishes the newest", async () => {
    const { published, arrive, handle, settle, versionsSince } = await start();
    const before = published().length;
    arrive(2);
    await handle(2);
    arrive(3);
    await settle();
    expect(versionsSince(before)).toEqual([]);
    await handle(3);
    await settle();
    expect(versionsSince(before)).toEqual([3]);
    expect(unclosedAt(published().at(-1)!)).toEqual([10]);
  }, 60_000);

  it(`publishes after ${SKIPS_IN_A_ROW} skips in a row under steady typing, for the version handled at that moment`, async () => {
    const { published, arrive, handle, settle, versionsSince } = await start();
    const before = published().length;
    for (let version = 2; version <= 11; version += 1) {
      arrive(version);
      await handle(version);
      if (version < 11) {
        arrive(version + 1);
      }
      await settle();
    }
    expect(versionsSince(before)).toEqual([4, 7, 10, 11]);
    for (const p of published().slice(before)) {
      expect(unclosedAt(p)).toEqual([8 + p.version! - 1]);
    }
  }, 60_000);

  it("publishes a single key at once when no newer change has arrived", async () => {
    const { published, arrive, handle, settle, versionsSince } = await start();
    const before = published().length;
    arrive(2);
    await handle(2);
    await settle();
    expect(versionsSince(before)).toEqual([2]);
  }, 60_000);

  it("does not skip a publish for a newer change that carries no content", async () => {
    const { published, arrive, handle, settle, versionsSince } = await start();
    const before = published().length;
    arrive(2);
    await handle(2);
    arrive(3, false);
    await settle();
    expect(versionsSince(before)).toEqual([2]);
    await handle(3, false);
    await settle();
    expect(versionsSince(before)).toEqual([2]);
  }, 60_000);

  it("publishes a skipped version once the newer change it waited for is handled without being applied", async () => {
    const { published, arrive, handle, settle, versionsSince } = await start();
    const before = published().length;
    arrive(2);
    await handle(2);
    arrive(3);
    await settle();
    expect(versionsSince(before)).toEqual([]);
    await handle(3, false);
    await settle();
    expect(published().slice(before).map(unclosedAt)).toEqual([[9]]);
  }, 60_000);

  it("forgets a change that arrived for a script that closed before handling it", async () => {
    const { workspace, published, arrive, settle, versionsSince, open } = await start();
    arrive(5);
    await quietly(() => workspace.closeTextDocument({ textDocument: { uri: MAIN } }));
    await open();
    const before = published().length;
    arrive(2);
    await quietly(() =>
      workspace.changeTextDocument({
        textDocument: { uri: MAIN, version: 2 },
        contentChanges: [{ range: { start: { line: 1, character: 2 }, end: { line: 1, character: 2 } }, text: "x" }],
      }),
    );
    await settle();
    expect(versionsSince(before)).toEqual([2]);
  }, 60_000);
});
