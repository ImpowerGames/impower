import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureDefinitionPreview, EditDefinitionInPreview } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { expect, it, vi } from "vitest";
import { createPlayerHarness, LoopbackConnection, settle } from "./playerHarness";
import { holdInspection, installWorkspaceAdapter } from "./workspaceAdapter";

vi.mock("../../src/main/workers/workspace.worker", () => ({ default: "" }));

const owner = "file:///library/dock.sd";
const child = "file:///library/voices/percussion.sd";
const main = "scene start\n  We wait.\n  We sail.\nend\ndefine reed as synth with\n  pitch = { frequency = 320 }\nend\n";
const voice = "define flute as reed with\n  volume = 0.7\nend\n";
const start = { file: owner, line: 1 };
const below = (version: number) => {
  const at = { line: 3, character: 0 };
  return { textDocument: { uri: child, version }, contentChanges: [{ range: { start: at, end: at }, text: "\n" }] };
};

import { DEFAULT_DESCRIPTION_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_DESCRIPTION_DEFINITIONS";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";

it("preserves a verified-by-compiler selection on the first edit after a file snapshot initializes the mounted player", async () => {
  const files = [{ uri: owner, text: main }, { uri: child, text: voice }];
  const player = await createPlayerHarness({ files, startFrom: start });
  const { adapter } = installWorkspaceAdapter(player, new LoopbackConnection());
  const c = player.controller;
  const compiling = vi.spyOn(adapter, "compile");
  window.requestAnimationFrame ??= cb => window.setTimeout(() => cb(performance.now()), 0);
  Object.assign(adapter, { _initializedCompiler: true });
  Object.assign(player.workspace, {
    inspectDefinition: adapter.inspectDefinition.bind(adapter),
    sourceVersion: adapter.sourceVersion.bind(adapter),
    sourceGeneration: adapter.sourceGeneration.bind(adapter),
    compileTextDocument: adapter.compileTextDocument.bind(adapter),
  });
  c.registerProtocolHandlers();
  const held = holdInspection(player);
  try {
    await adapter.initialize({
      rootUri: "file:///library", capabilities: {},
      initializationOptions: {
        settings: { scriptFiles: "**/*.sd" }, uri: owner, startFrom: start, skipValidation: true,
        files: files.map(file => ({ ...file, version: 1, languageId: "sparkdown", src: file.uri, width: 0, height: 0 })),
        definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS, descriptions: DEFAULT_DESCRIPTION_DEFINITIONS },
      },
    });
    await vi.waitFor(() => expect(compiling).toHaveBeenCalled());
    const program = await compiling.mock.results[0]!.value;
    expect(program?.scripts[child]).toBe(1);
    await player.select(1, owner);
    sendProtocolMessage(ConfigureDefinitionPreview.notification({ visible: true, followsCursor: false, playInspectorAudio: true }));
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri: child, line: 1, sourceVersion: 1 }));
    await held.reached;
    const record = c._inspectors.get("synth").commands[0];
    const compilerAtIssue = held.responses[0]?.target;
    expect(compilerAtIssue).toMatchObject({ name: "flute", version: 1 });
    const mapAtIssue = adapter.textDocumentVersion(child);
    const params = below(2);
    sendProtocolMessage(DidChangeTextDocumentMessage.type.notification(params));
    await adapter.changeTextDocument(params);
    held.release();
    await vi.waitFor(() => expect(compiling.mock.calls.length).toBeGreaterThan(1));
    await compiling.mock.results.at(-1)!.value;
    await settle(40);
    const result = { snapshot: program?.scripts[child], mapAtIssue, compilerAtIssue: compilerAtIssue?.version,
      state: record.state, target: c._inspectors.get("synth").state?.target?.name };
    expect(result.target).toBe("flute");
  } finally {
    held.restore();
    player.dispose();
  }
}, 30000);
