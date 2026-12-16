import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const MAIN = "file:///project/main.sd";
const TEXT = "scene start\n  Hello [[ here.\nend\n";
const STOPS_IN_A_ROW = 2;

type Range = { start: { line: number; character: number }; end: { line: number; character: number } };
type Published = { uri: string; version?: number; diagnostics: { range: Range; message: unknown }[] };

const messageOf = (message: unknown) => (typeof message === "string" ? message : (message as { value: string }).value);
const UNCLOSED = /opens no directive/;

class PacedWorkspace extends TestWorkspace {
  held: Promise<void> | undefined;
  betweenSteps: (() => Promise<void>) | undefined;

  hold() {
    this.held = new Promise(() => undefined);
  }

  protected override async compileDocument(uri: string) {
    await this.held;
    return super.compileDocument(uri);
  }

  protected override async nextTask() {
    await super.nextTask();
    await this.betweenSteps?.();
  }
}

async function start() {
  vi.stubGlobal("self", globalThis);
  const workspace = new PacedWorkspace(silentConnection);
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
  await quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: TEXT } }));
  await vi.waitFor(() => expect(published().at(-1)?.version).toBe(1), { timeout: 20_000 });
  workspace.hold();
  const version = () => (workspace as any)._documents.get(MAIN).version as number;
  const type = () =>
    quietly(() =>
      workspace.changeTextDocument({
        textDocument: { uri: MAIN, version: version() + 1 },
        contentChanges: [{ range: { start: { line: 1, character: 2 }, end: { line: 1, character: 2 } }, text: "x" }],
      }),
    );
  const settle = () => new Promise((resolve) => setTimeout(resolve, 150));
  const versionsSince = (count: number) => published().slice(count).map((p) => p.version);
  return { workspace, published, version, type, settle, versionsSince };
}

const unclosedAt = (published: Published) =>
  published.diagnostics.filter((d) => UNCLOSED.test(messageOf(d.message))).map((d) => d.range.start.character);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a fast-tier publish for an outdated version stops when a newer key is waiting (I-3581)", () => {
  it("stops the outdated publish between steps and publishes only the newest version", async () => {
    const { workspace, published, type, settle, versionsSince } = await start();
    const before = published().length;
    let typed = false;
    workspace.betweenSteps = async () => {
      if (!typed) {
        typed = true;
        await type();
      }
    };
    await type();
    await settle();
    expect(versionsSince(before)).toEqual([3]);
    expect(unclosedAt(published().at(-1)!)).toEqual([10]);
  }, 60_000);

  it(`finishes a publish after ${STOPS_IN_A_ROW} stops in a row under steady typing, for the version current at that moment`, async () => {
    const { workspace, published, version, type, settle, versionsSince } = await start();
    const before = published().length;
    workspace.betweenSteps = async () => {
      if (version() < 11) {
        await type();
      }
    };
    for (let key = 0; key < 3; key += 1) {
      await type();
      await settle();
    }
    expect(versionsSince(before)).toEqual([5, 9, 11]);
    for (const p of published().slice(before)) {
      expect(unclosedAt(p)).toEqual([8 + p.version! - 1]);
    }
    const last = published().at(-1)!;
    workspace.betweenSteps = undefined;
    (workspace as any).publishFastTier(MAIN);
    expect(published().at(-1)).toEqual(last);
  }, 60_000);

  it("stops a publish in flight without sending it when its script closes between steps", async () => {
    const { workspace, published, type, settle } = await start();
    const before = published().length;
    workspace.betweenSteps = async () => {
      workspace.betweenSteps = undefined;
      await quietly(() => workspace.closeTextDocument({ textDocument: { uri: MAIN } }));
    };
    await type();
    await settle();
    expect(published().slice(before).filter((p) => p.version === 2)).toEqual([]);
  }, 60_000);
});
