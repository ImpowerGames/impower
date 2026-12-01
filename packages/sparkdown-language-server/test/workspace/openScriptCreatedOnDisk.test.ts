import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));

const uri = "file:///project/renamed.sd";

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((done) => { release = done; });
  return { release, wait };
}

async function setup(disk: string) {
  const workspace = new TestWorkspace(silentConnection);
  workspace.loadConfiguration({ scriptFiles: "**/*.sd" });
  await quietly(() => workspace.loadCompiler({ files: [], workspace: "file:///project" } as never));
  Reflect.get(workspace, "markProjectLoaded").call(workspace);
  const read = gate();
  Object.assign(workspace, {
    getFileText: async () => { await read.wait; return disk; }, getFileSrc: async () => uri,
    getFileVersion: async () => 1, getFileLanguageId: async () => "sparkdown",
  });
  const open = async (text: string, version: number) => {
    await workspace.openTextDocument({ textDocument: { uri, text, version, languageId: "sparkdown" } });
    await Reflect.get(workspace, "_documentUpdates");
  };
  const documents = () => {
    const provider = workspace.document(uri);
    const compiler = workspace.worker.compiler.documents.get(uri);
    return { provider: [provider?.getText(), provider?.version], compiler: [compiler?.getText(), compiler?.version] };
  };
  return { workspace, read, open, documents };
}

beforeEach(() => { vi.stubGlobal("self", globalThis); });
afterEach(() => { vi.unstubAllGlobals(); });

it("keeps an open script's unsaved text and revision in both its documents when its creation on disk is handled after it was opened", async () => {
  const disk = "define bell as synth with\n  pitch = { frequency = 330 }\nend\n";
  const unsaved = disk.replace("330", "770");
  const f = await setup(disk);
  const creating = f.workspace.createFile(uri);
  await f.open(unsaved, 7);
  f.read.release();
  await creating;
  expect(f.workspace.textDocumentVersion(uri)).toBe(7);
  expect(f.documents()).toEqual({ provider: [unsaved, 7], compiler: [unsaved, 7] });
}, 15000);

it("keeps a reopened script's document when a deletion it superseded is applied after the reopen, and forgets the deleted file", async () => {
  const f = await setup("scene start\n  Written.\nend\n");
  const earlier = "scene start\n  -> missing\nend\n";
  const successor = "scene start\n  Successor.\nend\n";
  const watching = f.workspace.createFile(uri);
  await f.open(earlier, 3);
  const deleting = f.workspace.deleteFile(uri);
  await f.workspace.closeTextDocument({ textDocument: { uri } });
  await f.open(successor, 1);
  f.read.release();
  await Promise.all([watching, deleting]);
  expect(f.documents()).toEqual({ provider: [successor, 1], compiler: [successor, 1] });
  expect((Reflect.get(f.workspace, "_watchedFiles") as Map<string, unknown>).has(uri)).toBe(false);
}, 15000);
