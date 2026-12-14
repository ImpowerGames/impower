import { afterEach, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const MAIN = "file:///project/main.sd";
const OTHER = "file:///project/other.sd";

type Published = { uri: string; version?: number; diagnostics: { message: unknown }[] };

class HeldWorkspace extends TestWorkspace {
  held: Promise<void> | undefined;
  release: (() => void) | undefined;
  waiting = false;

  hold() {
    this.held = new Promise((resolve) => (this.release = resolve));
  }

  open() {
    const release = this.release;
    this.held = undefined;
    this.release = undefined;
    release?.();
  }

  protected override async compileDocument(uri: string) {
    if (this.held) this.waiting = true;
    await this.held;
    return super.compileDocument(uri);
  }
}

const file = (uri: string, text: string) => ({
  uri,
  type: "script",
  name: uri.split("/").pop()!.replace(/\.sd$/, ""),
  ext: "sd",
  text,
  version: 1,
  languageId: "sparkdown",
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const texts = {
  [MAIN]: "scene start\n  Hello.\n  -> next\nend\n",
  [OTHER]: "scene next\n  Hello.\n  [[show missing_a]]\nend\n",
};

async function start() {
  vi.stubGlobal("self", globalThis);
  const workspace = new HeldWorkspace(silentConnection);
  const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
  vi.spyOn(workspace as any, "requestRefresh").mockImplementation(() => undefined);
  const files = Object.entries(texts).map(([uri, text]) => file(uri, text));
  await quietly(() => workspace.loadCompiler({ files, workspace: "file:///project" } as never));
  Object.assign(workspace as any, { _scriptFilePattern: /\.sd$/ });
  for (const f of files) (workspace as any)._watchedFiles.set(f.uri, f);
  const latest = (uri: string) =>
    sent.mock.calls
      .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as Published).uri === uri)
      .map(([, params]) => params as Published)
      .at(-1);
  const shows = (uri: string) => (latest(uri)?.diagnostics ?? []).some((d) => /missing_a/.test(typeof d.message === "string" ? d.message : (d.message as { value: string }).value));
  for (const [uri, text] of Object.entries(texts)) {
    await quietly(() => workspace.openTextDocument({ textDocument: { uri, languageId: "sparkdown", version: 1, text } }));
  }
  await vi.waitFor(() => expect(shows(OTHER)).toBe(true), { timeout: 20_000 });
  return { workspace, latest, shows };
}

it("discards a compile of an entry script deleted while the compile ran, and publishes none of its diagnostics", async () => {
  const { workspace, latest, shows } = await start();
  workspace.hold();
  const delivered = new Promise<void>((resolve) => {
    const original = workspace.onCompiledTextDocument.bind(workspace);
    vi.spyOn(workspace, "onCompiledTextDocument").mockImplementation((params) => {
      original(params);
      resolve();
    });
  });
  await quietly(() => workspace.changeTextDocument({ textDocument: { uri: MAIN, version: 2 }, contentChanges: [{ range: { start: { line: 1, character: 2 }, end: { line: 1, character: 2 } }, text: "Oh " }] }));
  await vi.waitFor(() => expect(workspace.waiting).toBe(true));
  workspace.onDeletedFile(file(MAIN, texts[MAIN]) as never);
  expect(shows(OTHER)).toBe(false);

  workspace.open();
  await delivered;
  expect(latest(OTHER)?.diagnostics ?? []).toEqual([]);
  expect((workspace as any)._entryPrograms.has(MAIN)).toBe(false);
}, 60_000);

it("publishes a deleted entry script's diagnostics again once it is reopened without a creation notice", async () => {
  const { workspace, shows } = await start();
  workspace.onDeletedFile(file(MAIN, texts[MAIN]) as never);
  expect(shows(OTHER)).toBe(false);
  await quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 3, text: texts[MAIN] } }));
  await vi.waitFor(() => expect(shows(OTHER)).toBe(true), { timeout: 20_000 });
  expect((workspace as any)._entryPrograms.has(MAIN)).toBe(true);
}, 60_000);
