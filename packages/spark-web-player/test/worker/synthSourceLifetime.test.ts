import { expect, it, vi } from "vitest";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureDefinitionPreview, EditDefinitionInPreview } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { DidChangeWatchedFilesMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidChangeWatchedFilesMessage";
import { FileChangeType } from "@impower/spark-editor-protocol/src/enums/FileChangeType";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/CompileProgramMessage";
import { createPlayerHarness, LoopbackConnection, settle } from "./playerHarness";
import { holdInspection, installWorkspaceAdapter } from "./workspaceAdapter";

vi.mock("../../src/main/workers/workspace.worker", () => ({ default: "" }));

const root = "file:///library/main.sd";
const child = "file:///library/voices.sd";
const moved = "file:///library/moved.sd";
const scene = "scene start\n  Waiting.\nend\n";
const voice = (pitch: number, name = "bell") => `define ${name} as synth with\n  pitch = { frequency = ${pitch} }\nend\n`;
const startFrom = { file: root, line: 1 };
const below = (uri: string, version: number) => {
  const at = { line: 3, character: 0 };
  return { textDocument: { uri, version }, contentChanges: [{ range: { start: at, end: at }, text: "\n" }] };
};

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { release, wait };
}

async function setup() {
  const player = await createPlayerHarness({ files: [{ uri: root, text: scene }, { uri: child, text: voice(330) }], startFrom });
  window.requestAnimationFrame ??= cb => window.setTimeout(() => cb(performance.now()), 0);
  const wire = new LoopbackConnection();
  const host = new LoopbackConnection();
  host.peer = wire;
  const { adapter, versions } = installWorkspaceAdapter(player, wire);
  const c = player.controller;
  adapter.loadConfiguration({ scriptFiles: "**/*.sd" });
  Reflect.get(adapter, "markProjectLoaded").call(adapter);
  versions.set(root, 1);
  versions.set(child, 1);
  Reflect.get(adapter, "_watchedFiles").set(child, { uri: child, type: "script", name: "voices", ext: "sd", version: 1, languageId: "sparkdown", text: voice(330) });
  const compile = async () => {
    const program = await adapter.compile(root, true);
    await settle(12);
    return program;
  };
  Object.assign(player.workspace, {
    inspectDefinition: adapter.inspectDefinition.bind(adapter), sourceGeneration: adapter.sourceGeneration.bind(adapter),
    sourceVersion: adapter.sourceVersion.bind(adapter), compileTextDocument: adapter.compileTextDocument.bind(adapter),
  });
  c.registerProtocolHandlers();
  await compile();
  await player.select(1, root);
  sendProtocolMessage(ConfigureDefinitionPreview.notification({ visible: true, followsCursor: false, playInspectorAudio: true }));
  const press = (uri: string, version: number) => sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri, sourceVersion: version, line: 1 }));
  const open = (uri: string, version: number, text: string) => adapter.openTextDocument({ textDocument: { uri, version, text, languageId: "sparkdown" } });
  const disk = (text: string, version: number, slow?: Promise<void>) => Object.assign(adapter, {
    getFileText: async () => { await slow; return text; }, getFileVersion: async () => version,
    getFileSrc: async (uri: string) => uri, getFileLanguageId: async () => "sparkdown",
  });
  const pitch = () => c._inspectors.get("synth").state?.audio?.pitch[0];
  const ready = (hz: number) => vi.waitFor(() => expect(pitch()).toBe(hz), { timeout: 4000 });
  const dispose = async () => { await settle(90); player.dispose(); };
  return { player, adapter, c, host, wire, compile, press, open, disk, pitch, ready, dispose };
}

it("inspects the unsaved text of a dirty editor that was renamed and opened before its creation was handled", async () => {
  const f = await setup();
  try {
    await f.open(moved, 1, voice(770));
    await Reflect.get(f.adapter, "_documentUpdates");
    f.disk(voice(330), 1);
    await f.adapter.createFile(moved);
    await f.compile();
    f.press(moved, 1);
    await f.ready(770);
  } finally { await f.dispose(); }
}, 30000);

it("keeps an editor's unsaved text and revision when a closed-file read finishes after the script was opened", async () => {
  const f = await setup();
  const slow = gate(), started = gate();
  try {
    f.disk(voice(330), 1);
    const read = f.adapter.getFileText.bind(f.adapter);
    Object.assign(f.adapter, { getFileText: async (uri: string) => { started.release(); await slow.wait; return read(uri); } });
    const changing = f.adapter.changeFile(child);
    await started.wait;
    await f.open(child, 2, voice(770));
    await Reflect.get(f.adapter, "_documentUpdates");
    slow.release();
    await changing;
    await f.compile();
    f.press(child, 2);
    await f.ready(770);
    expect(f.adapter.sourceVersion(child)).toBe(2);
  } finally { slow.release(); await f.dispose(); }
}, 30000);

it("does not show a reply for a discarded buffer after the script was closed and reopened", async () => {
  const f = await setup();
  try {
    await f.open(child, 2, voice(770, "unsaved"));
    await f.compile();
    const held = holdInspection(f.player);
    try {
      const command = vi.spyOn(f.c, "editDefinitionInPreview");
      f.press(child, 2);
      await held.reached;
      expect(held.responses[0]?.target?.name).toBe("unsaved");
      await f.adapter.closeTextDocument({ textDocument: { uri: child } });
      await f.open(child, 1, voice(330));
      const edit = below(child, 2);
      sendProtocolMessage(DidChangeTextDocumentMessage.type.notification(edit));
      await f.adapter.changeTextDocument(edit);
      await Reflect.get(f.adapter, "_documentUpdates");
      held.release();
      await command.mock.results[0]!.value;
      expect(f.c._inspectors.get("synth").state?.target.name).not.toBe("unsaved");
    } finally { held.restore(); }
  } finally { await f.dispose(); }
}, 30000);

it("keeps a command for a reopened successor when the previous script's deletion is applied late", async () => {
  const f = await setup();
  const slow = gate();
  try {
    f.disk(voice(880, "tuba"), 1, slow.wait);
    const outstanding = f.adapter.changeFile(child);
    const bumped = gate();
    f.wire.addEventListener("message", () => { if (f.adapter.sourceGeneration(child) === 3) bumped.release(); });
    f.host.postMessage(DidChangeWatchedFilesMessage.type.notification({ changes: [
      { uri: child, type: FileChangeType.Deleted }, { uri: child, type: FileChangeType.Created },
    ] }));
    await bumped.wait;
    await f.open(child, 1, voice(880, "tuba"));
    f.press(child, 1);
    const record = f.c._inspectors.get("synth").commands[0]!;
    expect(record.generation).toBe(3);
    slow.release();
    await outstanding;
    await Reflect.get(f.adapter, "_fileUpdates");
    await f.compile();
    await f.ready(880);
    expect(record.state).toBe("admitted");
  } finally { slow.release(); await f.dispose(); }
}, 30000);

it("opens the recreated synth after an open script was deleted and recreated on disk", async () => {
  const f = await setup();
  try {
    await f.open(child, 1, voice(330));
    f.press(child, 1);
    await f.ready(330);
    await f.adapter.deleteFile(child);
    f.disk(voice(200, "tuba"), 1);
    await f.adapter.createFile(child);
    await f.compile();
    f.press(child, 1);
    await f.ready(200);
    expect(f.c._inspectors.get("synth").state?.target.name).toBe("tuba");
  } finally { await f.dispose(); }
}, 30000);

it("keeps a command for an open new script when the watcher confirms its creation late", async () => {
  const f = await setup();
  try {
    await f.open(moved, 1, voice(450, "lyre"));
    await f.compile();
    f.disk(voice(450, "lyre"), 1);
    const held = holdInspection(f.player);
    try {
      f.press(moved, 1);
      const record = f.c._inspectors.get("synth").commands[0]!;
      await held.reached;
      const creating = f.adapter.createFile(moved);
      held.release();
      await creating;
      await f.compile();
      await f.ready(450);
      expect(record.state).toBe("admitted");
    } finally { held.restore(); }
  } finally { await f.dispose(); }
}, 30000);

it("keeps showing a synth refreshed from a same-name replacement through a later disjoint edit", async () => {
  const f = await setup();
  try {
    f.press(child, 1);
    await f.ready(330);
    f.disk(voice(880), 1);
    await f.adapter.changeFile(child);
    await f.compile();
    await f.ready(880);
    await f.open(child, 1, voice(880));
    const edit = below(child, 2);
    await f.adapter.changeTextDocument(edit);
    await Reflect.get(f.adapter, "_documentUpdates");
    await f.compile();
    sendProtocolMessage(DidChangeTextDocumentMessage.type.notification(edit));
    await f.compile();
    expect(f.c._inspectors.get("synth").showing).toBe(true);
    await f.ready(880);
  } finally { await f.dispose(); }
}, 30000);

it("keeps the source generation a compile was requested with when its response is delayed", async () => {
  const f = await setup();
  const reply = gate(), reached = gate();
  const send = f.player.page.sendRequest.bind(f.player.page);
  let first = true;
  const spy = vi.spyOn(f.player.page, "sendRequest").mockImplementation(async (method: any, params: any) => {
    const result = await send(method, params);
    if (first && method.method === CompileProgramMessage.method) {
      first = false;
      reached.release();
      await reply.wait;
    }
    return result;
  });
  try {
    const compileDocument = Reflect.get(f.adapter, "compileDocument").bind(f.adapter);
    const pending = compileDocument(root);
    await reached.wait;
    f.disk(voice(880), 1);
    await f.adapter.changeFile(child);
    expect(f.adapter.sourceGeneration(child)).toBe(1);
    reply.release();
    const stamps = [(await pending).sources[child], (await compileDocument(root)).sources[child]];
    expect(stamps).toEqual([0, 1]);
  } finally { reply.release(); spy.mockRestore(); await f.dispose(); }
}, 30000);

it("applies a watched batch in event order, leaving a script created and then deleted within it absent", async () => {
  const f = await setup();
  const middle = "file:///library/intermediate.sd";
  Object.assign(f.adapter, {
    getFileText: async (uri: string) => {
      if (uri === middle) throw new DOMException("intermediate.sd no longer exists", "NotFoundError");
      return voice(450);
    },
    getFileVersion: async () => 1, getFileSrc: async (uri: string) => uri, getFileLanguageId: async () => "sparkdown",
  });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const handler = [...Reflect.get(f.wire, "_listeners")].at(-1) as (event: { data: unknown }) => Promise<void>;
    await handler({ data: DidChangeWatchedFilesMessage.type.notification({ changes: [
      { uri: child, type: FileChangeType.Deleted }, { uri: middle, type: FileChangeType.Created },
      { uri: middle, type: FileChangeType.Deleted }, { uri: moved, type: FileChangeType.Created },
    ] }) });
    await Reflect.get(f.adapter, "_fileUpdates");
    expect(f.adapter.textDocumentExists(middle)).toBe(false);
    expect(f.adapter.textDocumentExists(moved)).toBe(true);
  } finally { warn.mockRestore(); await f.dispose(); }
}, 30000);
