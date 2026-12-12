import { expect, it, vi } from "vitest";
import { DidChangeWatchedFilesMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidChangeWatchedFilesMessage";
import { FileChangeType } from "@impower/spark-editor-protocol/src/enums/FileChangeType";
import { createPlayerHarness, LoopbackConnection, settle } from "./playerHarness";
import { installWorkspaceAdapter } from "./workspaceAdapter";

vi.mock("../../src/main/workers/workspace.worker", () => ({ default: "" }));

const root = "file:///library/main.sd";
const scene = "scene start\n  Waiting.\nend\n";

it("compiles an entry deleted and created again in one watched-files batch (#3425)", async () => {
  const player = await createPlayerHarness({ files: [{ uri: root, text: scene }], startFrom: { file: root, line: 1 } });
  const wire = new LoopbackConnection();
  const host = new LoopbackConnection();
  host.peer = wire;
  const { adapter, versions } = installWorkspaceAdapter(player, wire);
  adapter.loadConfiguration({ scriptFiles: "**/*.sd" });
  Reflect.get(adapter, "markProjectLoaded").call(adapter);
  versions.set(root, 1);
  Reflect.get(adapter, "_watchedFiles").set(root, {
    uri: root,
    type: "script",
    name: "main",
    ext: "sd",
    version: 1,
    languageId: "sparkdown",
    text: scene,
  });
  Object.assign(adapter, {
    getFileText: async () => scene,
    getFileVersion: async () => 1,
    getFileSrc: async (uri: string) => uri,
    getFileLanguageId: async () => "sparkdown",
  });
  try {
    expect(await adapter.compile(root, true)).toBeDefined();
    host.postMessage(
      DidChangeWatchedFilesMessage.type.notification({
        changes: [
          { uri: root, type: FileChangeType.Deleted },
          { uri: root, type: FileChangeType.Created },
        ],
      }),
    );
    await settle(40);
    await Reflect.get(adapter, "_fileUpdates");
    expect(await adapter.compile(root, true)).toBeDefined();
  } finally {
    await settle(40);
    player.dispose();
  }
}, 30_000);
