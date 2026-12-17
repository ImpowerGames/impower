import { expect, it, vi } from "vitest";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureDefinitionPreview, EditDefinitionInPreview } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { DidChangeWatchedFilesMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidChangeWatchedFilesMessage";
import { FileChangeType } from "@impower/spark-editor-protocol/src/enums/FileChangeType";
import { UpdateCompilerDocumentMessage } from "@impower/sparkdown/src/compiler/classes/messages/UpdateCompilerDocumentMessage";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/CompileProgramMessage";
import { InspectDefinitionMessage } from "@impower/sparkdown/src/compiler/classes/messages/InspectDefinitionMessage";
import { createPlayerHarness, LoopbackConnection, settle } from "./playerHarness";
import { holdInspection, installWorkspaceAdapter } from "./workspaceAdapter";

vi.mock("../../src/main/workers/workspace.worker", () => ({ default: "" }));

const root = "file:///library/dock.sd";
const child = "file:///library/voices/sound.sd";
const startFrom = { file: root, line: 1 };
const mainText = "scene start\n  Ships wait.\nend\ndefine synth.reed {\n  pitch = { frequency = 320 }\n}\n";
const childText = "define synth.flute as reed {\n  volume = 0.7\n}\n";

const harbor = "file:///library/voices/harbor.sd";
const harborText = "scene harbor\n  Gulls.\nend\ndefine synth.reed {\n  pitch = { frequency = 440 }\n}\n";

async function open(extra: { uri: string; text: string }[] = []) {
  const player = await createPlayerHarness({ files: [{ uri: root, text: mainText }, { uri: child, text: childText }, ...extra], startFrom });
  window.requestAnimationFrame ??= cb => window.setTimeout(() => cb(performance.now()), 0);
  const c = player.controller;
  const raw = (uri: string) => player.page.sendRequest(CompileProgramMessage.type, { textDocument: { uri }, startFrom });
  async function compile(uri: string) {
    const params = await raw(uri);
    await c.handleCompiledProgram({ params });
    return params.program;
  }
  expect((await compile(root)).scripts[child]).toBe(1);
  await player.select(1, root);
  const connection = new LoopbackConnection();
  const { adapter, versions } = installWorkspaceAdapter(player, connection);
  versions.set(root, 1);
  versions.set(child, 1);
  adapter.loadConfiguration({ scriptFiles: "**/*.sd" });
  Reflect.get(adapter, "markProjectLoaded").call(adapter);
  Object.assign(player.workspace, {
    inspectDefinition: adapter.inspectDefinition.bind(adapter), sourceVersion: adapter.sourceVersion.bind(adapter),
    sourceGeneration: adapter.sourceGeneration.bind(adapter),
    compileTextDocument: ({ textDocument }: { textDocument: { uri: string } }) => compile(textDocument.uri),
  });
  const disk = (text: string, version: number) => Object.assign(adapter, {
    getFileText: async () => text, getFileVersion: async () => version,
    getFileSrc: async (uri: string) => uri, getFileLanguageId: async () => "sparkdown",
  });
  c.registerProtocolHandlers();
  const follow = (enabled: boolean) => sendProtocolMessage(ConfigureDefinitionPreview.notification({
    visible: true, followsCursor: enabled, playInspectorAudio: true, caret: { uri: child, line: 1 },
  }));
  follow(false);
  const press = () => sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri: child, line: 1, sourceVersion: 1 }));
  const pitch = () => c._inspectors.get("synth").state?.audio?.pitch[0];
  const label = () => c._inspectors.get("synth").state?.target.name;
  return { player, c, raw, compile, adapter, connection, disk, follow, press, pitch, label };
}

it("finds the parent in synth when another kind holds a define of the same name", async () => {
  const dock = "file:///library/dock.sd", port = "file:///library/voices/port.sd", flute = "file:///library/voices/flute.sd";
  const from = { file: dock, line: 1 };
  const player = await createPlayerHarness({ startFrom: from, files: [
    { uri: dock, text: "scene start\n  Dock.\nend\ndefine character.reed {\n  name = \"Reed\"\n}\n" },
    { uri: port, text: "scene port\n  Port.\nend\ndefine synth.reed {\n  pitch = { frequency = 440 }\n}\n" },
    { uri: flute, text: "define synth.flute as reed {\n}\n" },
  ] });
  window.requestAnimationFrame ??= cb => window.setTimeout(() => cb(performance.now()), 0);
  try {
    const compile = async (uri: string) => {
      const params = await player.page.sendRequest(CompileProgramMessage.type, { textDocument: { uri }, startFrom: from });
      await player.controller.handleCompiledProgram({ params });
    };
    await compile(dock);
    await player.select(1, dock);
    await player.held();
    const inspect = () => player.link.request(InspectDefinitionMessage, { type: "synth", uri: flute, sourceVersion: 1, line: 0 });
    expect((await inspect()).target).toMatchObject({ name: "flute", kind: "synth", parent: "reed" });
    await compile(port);
    await settle(15);
    const after = await inspect();
    expect(after.target).toMatchObject({ name: "flute", kind: "synth", parent: "reed" });
    expect(after).not.toHaveProperty("compileUri");
  } finally { player.dispose(); }
}, 30000);

it("opens a synth in a script whose creation on disk is handled after the editor opened it, as a rename does", async () => {
  const f = await open();
  const renamed = "file:///library/voices/renamed.sd";
  const lyre = "define synth.lyre {\n  pitch = { frequency = 450 }\n}\n";
  try {
    f.disk(lyre, 1);
    const creating = f.adapter.createFile(renamed);
    await f.adapter.openTextDocument({ textDocument: { uri: renamed, text: lyre, version: 1, languageId: "sparkdown" } });
    await creating;
    expect(f.adapter.sourceVersion(renamed)).toBe(1);
    expect((await f.compile(root)).scripts[renamed]).toBe(1);
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri: renamed, line: 1, sourceVersion: 1 }));
    await vi.waitFor(() => expect(f.pitch()).toBe(450), { timeout: 8000 });
    expect(f.label()).toBe("lyre");
  } finally { f.player.dispose(); }
}, 30000);

it("counts every replacement in one watched-file message before the next message is handled", async () => {
  const f = await open();
  try {
    f.disk(childText.replace("flute", "oboe"), 1);
    const seen: number[] = [];
    f.connection.addEventListener("message", () => { seen.push(f.adapter.sourceGeneration(child)); });
    const host = new LoopbackConnection();
    host.peer = f.connection;
    host.postMessage(DidChangeWatchedFilesMessage.type.notification({
      changes: [{ uri: child, type: FileChangeType.Deleted }, { uri: child, type: FileChangeType.Created }],
    }));
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen).toEqual([2]);
    await settle(60);
  } finally { f.player.dispose(); }
}, 30000);

it("resolves the child through the held owner when two current owners resolve its parent differently", async () => {
  const f = await open([{ uri: harbor, text: harborText }]);
  const inspected = vi.spyOn(f.player.workspace as unknown as { inspectDefinition: (_type: string, point: unknown) => Promise<unknown> }, "inspectDefinition");
  try {
    expect(Object.keys((await f.raw(harbor)).program.scripts).sort()).toEqual([harbor, child]);
    expect((await f.compile(root)).scripts).toHaveProperty([harbor], 1);
    f.press();
    await vi.waitFor(() => expect(f.pitch()).toBe(320));
    const before = inspected.mock.calls.length;
    await f.compile(harbor);
    await settle(60);
    expect(inspected.mock.calls.length).toBeGreaterThan(before);
    expect(f.pitch()).toBe(320);
    await f.player.select(1, harbor);
    await f.compile(harbor);
    await vi.waitFor(() => expect(f.pitch()).toBe(440));
    expect(f.label()).toBe("flute");
  } finally { f.player.dispose(); }
}, 30000);


it("a deleted file's higher compiled revision cannot admit a lookup early after the path is reused", async () => {
  const f = await open();
  const versions = Reflect.get(f.adapter, "_documentVersions");
  const below = (version: number) => {
    const p = { line: 3, character: 0 };
    return { textDocument: { uri: child, version }, contentChanges: [{ range: { start: p, end: p }, text: "\n" }] };
  };
  const change = (params: ReturnType<typeof below>) => sendProtocolMessage(DidChangeTextDocumentMessage.type.notification(params));
  const edit = async (version: number) => {
    const params = below(version);
    versions.set(child, version);
    change(params);
    await f.player.page.sendRequest(UpdateCompilerDocumentMessage.type, params);
    await f.compile(root);
  };
  try {
    f.press();
    await vi.waitFor(() => expect(f.pitch()).toBe(320));
    await edit(2);
    await edit(3);
    expect(f.c._inspectors.get("synth").state.target.version).toBe(3);
    Reflect.get(f.adapter, "_watchedFiles").set(child, { uri: child, type: "script", version: 3 });
    await f.adapter.deleteFile(child);
    expect(f.label()).toBeUndefined();
    f.disk(childText.replace("flute", "oboe"), 1);
    const created = await f.adapter.createFile(child);
    expect(created.version).toBe(1);
    await f.adapter.openTextDocument({ textDocument: { uri: child, text: created.text!, languageId: "sparkdown", version: 1 } });
    await f.compile(root);
    await settle(180);
    const ready = await f.adapter.inspectDefinition("synth", { uri: child, line: 1, sourceVersion: 1 });
    expect(ready).toMatchObject({ name: "oboe", version: 1 });
    const held = holdInspection(f.player);
    try {
      f.press();
      await held.reached;
      const params = below(2);
      versions.set(child, 2);
      change(params);
      await settle(30);
      await f.player.page.sendRequest(UpdateCompilerDocumentMessage.type, params);
      held.release();
      await f.compile(root);
      await settle(60);
      expect(f.label()).toBe("oboe");
    } finally { held.restore(); }
  } finally { f.player.dispose(); }
}, 30000);

it("releases the author command when a replacement's compile is already waiting as the old reply arrives", async () => {
  const f = await open();
  const held = holdInspection(f.player);
  const command = vi.spyOn(f.c, "editDefinitionInPreview");
  try {
    f.press();
    await held.reached;
    expect(held.responses[0]?.target?.name).toBe("flute");
    await f.adapter.closeTextDocument({ textDocument: { uri: child } });
    f.disk(childText.replace("flute", "oboe"), 2);
    await f.adapter.changeFile(child);
    const params = await f.raw(root);
    expect(params.program.scripts[child]).toBe(2);
    const loading = f.c.handleCompiledProgram({ params });
    let settled = false;
    void command.mock.results[0]!.value.then(() => { settled = true; });
    held.release();
    await loading;
    await settle();
    expect(settled).toBe(true);
    expect(f.label()).toBeUndefined();
  } finally {
    held.restore(); f.player.dispose();
  }
}, 30000);

it("clears an explicitly inspected declaration after a closed-file replacement removed it", async () => {
  const f = await open();
  try {
    f.press();
    await vi.waitFor(() => expect(f.pitch()).toBe(320));
    await f.adapter.closeTextDocument({ textDocument: { uri: child } });
    f.disk("scene different\n  Fin.\nend\n", 2);
    await f.adapter.changeFile(child);
    expect((await f.compile(root)).scripts[child]).toBe(2);
    await settle();
    expect(f.c.getGameState().inspectingDefinition).not.toBe(true);
  } finally {
    f.player.dispose();
  }
}, 30000);

it("refreshes a followed child's inherited pitch after the only watcher compile is child-only", async () => {
  const f = await open();
  try {
    f.follow(true);
    await vi.waitFor(() => expect(f.pitch()).toBe(320));
    expect(f.label()).toBe("flute");
    f.disk(mainText.replace("320", "690"), 2);
    await f.adapter.compile(child, true);
    expect(Reflect.get(f.adapter, "_lastCompiledUri")).toBe(child);
    await f.adapter.changeFile(root);
    await vi.waitFor(() => expect(f.pitch()).toBe(690), { timeout: 8000 });
    expect(f.label()).toBe("flute");
  } finally {
    f.player.dispose();
  }
}, 30000);

it("a child-only compile cannot switch away from the followed child's effective owner", async () => {
  const f = await open();
  try {
    f.follow(true);
    await vi.waitFor(() => expect(f.pitch()).toBe(320));
    const compiling = vi.spyOn(f.adapter, "compile");
    await f.adapter.openTextDocument({ textDocument: { uri: child, text: childText, version: 1, languageId: "sparkdown" } });
    await vi.waitFor(() => expect(compiling).toHaveBeenCalled(), { timeout: 4000 });
    const standalone = await compiling.mock.results[0]!.value;
    expect(standalone?.scripts[root]).toBeUndefined();
    await settle(70);
    expect(f.pitch()).toBe(320);
    f.disk(mainText.replace("320", "690"), 2);
    await f.adapter.changeFile(root);
    await vi.waitFor(() => expect(f.pitch()).toBe(690), { timeout: 8000 });
    expect(f.label()).toBe("flute");
  } finally { f.player.dispose(); }
}, 30000);

