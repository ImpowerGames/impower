import { expect, it, vi } from "vitest";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureSynthPreview, EditSynthInPreview } from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { UpdateCompilerDocumentMessage } from "@impower/sparkdown/src/compiler/classes/messages/UpdateCompilerDocumentMessage";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/CompileProgramMessage";
import { createPlayerHarness, LoopbackConnection, settle } from "./playerHarness";
import { holdInspection, installWorkspaceAdapter } from "./workspaceAdapter";

vi.mock("../../src/main/workers/workspace.worker", () => ({ default: "" }));

const root = "file:///library/dock.sd";
const child = "file:///library/voices/sound.sd";
const startFrom = { file: root, line: 1 };
const mainText = "scene start\n  Ships wait.\nend\ndefine reed as synth with\n  pitch = { frequency = 320 }\nend\n";
const childText = "define flute as reed with\n  volume = 0.7\nend\n";

async function open() {
  const player = await createPlayerHarness({ files: [{ uri: root, text: mainText }, { uri: child, text: childText }], startFrom });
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
  const { adapter, versions } = installWorkspaceAdapter(player, new LoopbackConnection());
  versions.set(root, 1);
  versions.set(child, 1);
  adapter.loadConfiguration({ scriptFiles: "**/*.sd" });
  Reflect.get(adapter, "markProjectLoaded").call(adapter);
  Object.assign(player.workspace, {
    inspectSynth: adapter.inspectSynth.bind(adapter), synthSourceVersion: adapter.synthSourceVersion.bind(adapter),
    compileTextDocument: ({ textDocument }: { textDocument: { uri: string } }) => compile(textDocument.uri),
  });
  const disk = (text: string, version: number) => Object.assign(adapter, {
    getFileText: async () => text, getFileVersion: async () => version,
    getFileSrc: async (uri: string) => uri, getFileLanguageId: async () => "sparkdown",
  });
  c.registerProtocolHandlers();
  const follow = (enabled: boolean) => sendProtocolMessage(ConfigureSynthPreview.notification({
    visible: true, followsCursor: enabled, playInspectorAudio: true, caret: { uri: child, line: 1 },
  }));
  follow(false);
  const press = () => sendProtocolMessage(EditSynthInPreview.notification({ uri: child, line: 1, sourceVersion: 1 }));
  const pitch = () => c._synth.state?.audio?.pitch[0];
  const label = () => c._synth.state?.target.name;
  return { player, c, raw, compile, adapter, disk, follow, press, pitch, label };
}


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
    expect(f.c._synth.state.target.version).toBe(3);
    Reflect.get(f.adapter, "_watchedFiles").set(child, { uri: child, type: "script", version: 3 });
    await f.adapter.deleteFile(child);
    expect(f.label()).toBeUndefined();
    f.disk(childText.replace("flute", "oboe"), 1);
    const created = await f.adapter.createFile(child);
    expect(created.version).toBe(1);
    await f.adapter.openTextDocument({ textDocument: { uri: child, text: created.text!, languageId: "sparkdown", version: 1 } });
    await f.compile(root);
    await settle(180);
    const ready = await f.adapter.inspectSynth({ uri: child, line: 1, sourceVersion: 1 });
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
  const command = vi.spyOn(f.c, "editSynthInPreview");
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
    expect(f.c.getGameState().inspectingSynth).not.toBe(true);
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
    await settle(70);
    const seen = { name: f.label(), pitch: f.pitch() };
    await f.compile(root);
    await vi.waitFor(() => expect(f.pitch()).toBe(690));
    expect(seen.pitch).toBe(690);
  } finally {
    f.player.dispose();
  }
}, 30000);

it("a child-only compile cannot switch away from the followed child's effective owner", async () => {
  const f = await open();
  try {
    f.follow(true);
    await vi.waitFor(() => expect(f.pitch()).toBe(320));
    const observed: { name: string | undefined; compileUri?: string; parent?: string }[] = [];
    const inspect = f.adapter.inspectSynth.bind(f.adapter);
    Object.assign(f.player.workspace, { inspectSynth: async (p: any) => {
      const r: any = await inspect(p);
      observed.push({ name: (r?.target ?? r)?.name, compileUri: r?.compileUri, parent: (r?.target ?? r)?.parent });
      return r;
    } });
    const compiling = vi.spyOn(f.adapter, "compile");
    await f.adapter.openTextDocument({ textDocument: { uri: child, text: childText, version: 1, languageId: "sparkdown" } });
    await vi.waitFor(() => expect(compiling).toHaveBeenCalled(), { timeout: 4000 });
    const standalone = await compiling.mock.results[0]!.value;
    expect(standalone?.scripts[root]).toBeUndefined();
    await settle(70);
    const afterChild = { name: f.label(), pitch: f.pitch(), program: f.c._program?.uri, inspect: [...observed] };
    f.disk(mainText.replace("320", "690"), 2);
    await f.adapter.changeFile(root);
    await settle(100);
    const afterWatch = { name: f.label(), pitch: f.pitch(), program: f.c._program?.uri, inspect: [...observed] };
    await f.compile(root);
    await vi.waitFor(() => expect(f.pitch()).toBe(690));
    expect(afterChild.pitch).toBe(320);
    expect(afterWatch.pitch).toBe(690);
  } finally { f.player.dispose(); }
}, 30000);

