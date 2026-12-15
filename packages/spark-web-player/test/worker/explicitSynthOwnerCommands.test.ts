import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureDefinitionPreview, EditDefinitionInPreview, type DefinitionPreviewPoint } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/CompileProgramMessage";
import { UpdateCompilerDocumentMessage } from "@impower/sparkdown/src/compiler/classes/messages/UpdateCompilerDocumentMessage";
import { expect, it, vi } from "vitest";
import { createPlayerHarness, LoopbackConnection, settle } from "./playerHarness";
import { holdInspection, installWorkspaceAdapter } from "./workspaceAdapter";

vi.mock("../../src/main/workers/workspace.worker", () => ({ default: "" }));

const owner = "file:///library/dock.sd";
const child = "file:///library/voices/percussion.sd";
const dock = "scene start\n  We wait.\n  We sail.\nend\ndefine reed as synth with\n  pitch = { frequency = 320 }\nend\n";
const voices = "define flute as reed with\n  volume = 0.7\nend\n";
const start = { file: owner, line: 1 };
const flute: DefinitionPreviewPoint = { uri: child, line: 1, sourceVersion: 1 };

const openLibrary = async () => {
  const player = await createPlayerHarness({
    files: [{ uri: owner, text: dock }, { uri: child, text: voices }],
    startFrom: start,
  });
  window.requestAnimationFrame ??= callback => window.setTimeout(() => callback(performance.now()), 0);
  const compiled: string[] = [];
  const compile = async (uri: string) => {
    const params = await player.page.sendRequest(CompileProgramMessage.type, { textDocument: { uri }, startFrom: start });
    await player.controller.handleCompiledProgram({ params });
    return params.program;
  };
  expect((await compile(owner)).scripts).toHaveProperty([child], 1);
  await player.select(start.line, owner);
  const { adapter, versions } = installWorkspaceAdapter(player, new LoopbackConnection());
  versions.set(owner, 1);
  versions.set(child, 1);
  Object.assign(player.workspace, {
    inspectDefinition: adapter.inspectDefinition.bind(adapter),
    sourceVersion: adapter.sourceVersion.bind(adapter),
    sourceGeneration: adapter.sourceGeneration.bind(adapter),
    compileTextDocument: async ({ textDocument }: { textDocument: { uri: string } }) => {
      compiled.push(textDocument.uri);
      await compile(textDocument.uri);
    },
  });
  player.controller.registerProtocolHandlers();
  sendProtocolMessage(ConfigureDefinitionPreview.notification({
    visible: true, followsCursor: false, playInspectorAudio: true, caret: { uri: owner, line: start.line },
  }));
  await settle();
  const edit = async (uri: string, text: string) => {
    const version = versions.get(uri)! + 1;
    const params = { textDocument: { uri, version }, contentChanges: [{ text }] };
    versions.set(uri, version);
    await player.page.sendRequest(UpdateCompilerDocumentMessage.type, params);
    sendProtocolMessage(DidChangeTextDocumentMessage.type.notification(params));
  };
  const command = vi.spyOn(player.controller, "editDefinitionInPreview");
  const pitch = () => player.controller._inspectors.get("synth").state?.audio?.pitch[0];
  const remove = async (uri: string) => {
    Reflect.get(adapter, "markProjectLoaded").call(adapter);
    (Reflect.get(adapter, "_watchedFiles") as Map<string, unknown>).set(uri, { uri, type: "script", version: versions.get(uri) });
    await adapter.deleteFile(uri);
    await settle();
  };
  return { player, compile, compiled, edit, command, pitch, remove, versions };
};

it("admits the command after its own edit reaches the player before the compiler has that revision", async () => {
  const { player, compile, compiled, command, pitch, versions } = await openLibrary();
  const inspection = holdInspection(player);
  try {
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", ...flute }));
    await inspection.reached;
    const range = { start: { line: 3, character: 0 }, end: { line: 3, character: 0 } };
    const params = { textDocument: { uri: child, version: 2 }, contentChanges: [{ range, text: "define spare as synth with\nend\n" }] };
    versions.set(child, 2);
    sendProtocolMessage(DidChangeTextDocumentMessage.type.notification(params));
    await settle();
    expect(player.controller._inspectors.get("synth").commands[0]).toMatchObject({ state: "pending", parked: "source", point: { line: 1, sourceVersion: 2 } });
    await player.page.sendRequest(UpdateCompilerDocumentMessage.type, params);
    inspection.release();
    await settle();
    expect(player.controller._inspectors.get("synth").commands[0]?.state).toBe("pending");
    await compile(owner);
    await command.mock.results[0]?.value;
    await vi.waitFor(() => expect(pitch()).toBe(320));
    expect(player.controller._inspectors.get("synth").state?.target).toMatchObject({ name: "flute", version: 2 });
    expect(compiled).toEqual([]);
  } finally {
    inspection.restore();
    player.dispose();
  }
}, 120_000);

it("opens the child after its parent changes while the Edit Synth reply is outstanding", async () => {
  const { player, compile, compiled, edit, command, pitch } = await openLibrary();
  const inspection = holdInspection(player);
  try {
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", ...flute }));
    await inspection.reached;
    expect(inspection.responses[0]?.target?.scripts).toMatchObject({ [owner]: 1, [child]: 1 });
    await edit(owner, dock.replace("320", "690"));
    inspection.release();
    await command.mock.results[0]?.value;
    await vi.waitFor(() => expect(pitch()).toBe(690));
    expect(command).toHaveBeenCalledTimes(1);
    expect(compiled).toEqual([owner]);
    expect(player.controller._inspectors.get("synth").state?.target.name).toBe("flute");
    await compile(owner);
    expect(pitch()).toBe(690);
  } finally {
    inspection.restore();
    player.dispose();
  }
}, 120_000);

it("compiles the owner Edit Synth asked for when a child-only compile arrives first", async () => {
  const { player, compiled, edit, command, pitch } = await openLibrary();
  await edit(owner, dock.replace("320", "690"));
  const inspection = holdInspection(player);
  try {
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", ...flute }));
    await inspection.reached;
    expect(inspection.responses[0]).toMatchObject({ target: null, compileUri: owner });
    const params = await player.page.sendRequest(CompileProgramMessage.type, { textDocument: { uri: child }, startFrom: start });
    expect(params.program.scripts).not.toHaveProperty([owner]);
    const competing = player.controller.handleCompiledProgram({ params });
    await settle();
    inspection.release();
    await competing;
    await command.mock.results[0]?.value;
    await vi.waitFor(() => expect(pitch()).toBe(690));
    expect(command).toHaveBeenCalledTimes(1);
    expect(compiled).toContain(owner);
    expect(player.controller._inspectors.get("synth").state?.target.name).toBe("flute");
  } finally {
    inspection.restore();
    player.dispose();
  }
}, 120_000);

it("retires the inspected synth when its script is deleted", async () => {
  const { player, command, pitch, remove } = await openLibrary();
  try {
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", ...flute }));
    await command.mock.results[0]?.value;
    await vi.waitFor(() => expect(pitch()).toBe(320));
    await remove(child);
    expect(player.controller._inspectors.get("synth").state).toBeNull();
    expect(player.controller.getGameState().inspectingDefinition).not.toBe(true);
  } finally {
    player.dispose();
  }
}, 120_000);

it("keeps another script's outstanding Edit Synth when the inspected script is deleted", async () => {
  const { player, command, pitch, remove } = await openLibrary();
  try {
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", ...flute }));
    await command.mock.results[0]?.value;
    await vi.waitFor(() => expect(pitch()).toBe(320));
    const inspection = holdInspection(player);
    try {
      sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri: owner, line: 5, sourceVersion: 1 }));
      await inspection.reached;
      expect(inspection.responses[0]?.target?.name).toBe("reed");
      await remove(child);
      inspection.release();
      await command.mock.results[1]?.value;
      await vi.waitFor(() => expect(player.controller._inspectors.get("synth").state?.target.name).toBe("reed"));
      expect(pitch()).toBe(320);
    } finally {
      inspection.restore();
    }
  } finally {
    player.dispose();
  }
}, 120_000);
