import { expect, it, vi } from "vitest";
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));

it("keeps an open script's unsaved text in both its documents when its creation on disk is handled after it was opened", async () => {
  vi.stubGlobal("self", globalThis);
  try {
    const uri = "file:///project/renamed.sd";
    const disk = "define bell as synth with\n  pitch = { frequency = 330 }\nend\n";
    const unsaved = disk.replace("330", "770");
    const workspace = new TestWorkspace(silentConnection);
    workspace.loadConfiguration({ scriptFiles: "**/*.sd" });
    await quietly(() => workspace.loadCompiler({ files: [], workspace: "file:///project" } as never));
    Reflect.get(workspace, "markProjectLoaded").call(workspace);
    let release!: () => void;
    const slow = new Promise<void>((done) => { release = done; });
    Object.assign(workspace, {
      getFileText: async () => { await slow; return disk; }, getFileSrc: async () => uri,
      getFileVersion: async () => 2, getFileLanguageId: async () => "sparkdown",
    });
    const creating = workspace.createFile(uri);
    await workspace.openTextDocument({ textDocument: { uri, text: unsaved, version: 2, languageId: "sparkdown" } });
    await Reflect.get(workspace, "_documentUpdates");
    release();
    await creating;
    expect({
      version: workspace.textDocumentVersion(uri),
      provider: workspace.document(uri)?.getText(),
      compiler: workspace.worker.compiler.documents.get(uri)?.getText(),
    }).toEqual({ version: 2, provider: unsaved, compiler: unsaved });
  } finally {
    vi.unstubAllGlobals();
  }
}, 15000);
