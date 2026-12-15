import { expect, it, vi } from "vitest";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureDefinitionPreview, EditDefinitionInPreview } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import { DidCloseTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidCloseTextDocumentMessage";
import { DidOpenTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidOpenTextDocumentMessage";
import { DidChangeWatchedFilesMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidChangeWatchedFilesMessage";
import { FileChangeType } from "@impower/spark-editor-protocol/src/enums/FileChangeType";
import { createPlayerHarness, LoopbackConnection, settle } from "./playerHarness";
import { holdInspection, installWorkspaceAdapter } from "./workspaceAdapter";

vi.mock("../../src/main/workers/workspace.worker", () => ({ default: "" }));

const root = "file:///library/main.sd";
const uri = "file:///library/voices.sd";
const source = (hz: number) => `define bell as synth with\n  pitch = { frequency = ${hz} }\nend\n`;

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { release, wait };
}

async function setup() {
  const player = await createPlayerHarness({ files: [{ uri: root, text: "scene start\n  Hello.\nend\n" }, { uri, text: source(330) }], startFrom: { file: root, line: 1 } });
  window.requestAnimationFrame ??= cb => window.setTimeout(() => cb(performance.now()), 0);
  const wire = new LoopbackConnection();
  const { adapter, versions } = installWorkspaceAdapter(player, wire);
  adapter.loadConfiguration({ scriptFiles: "**/*.sd", imageFiles: "**/*.png" });
  Reflect.get(adapter, "markProjectLoaded").call(adapter);
  versions.set(uri, 1);
  versions.set(root, 1);
  Reflect.get(adapter, "_watchedFiles").set(uri, { uri, text: source(330), version: 1, type: "script", ext: "sd", name: "voices", languageId: "sparkdown" });
  Object.assign(adapter, {
    getFileText: async () => source(330), getFileVersion: async () => 1,
    getFileLanguageId: async () => "sparkdown", getFileSrc: async (id: string) => id,
  });
  Object.assign(player.workspace, {
    inspectDefinition: adapter.inspectDefinition.bind(adapter), sourceGeneration: adapter.sourceGeneration.bind(adapter),
    sourceVersion: adapter.sourceVersion.bind(adapter), compileTextDocument: adapter.compileTextDocument.bind(adapter),
  });
  const apply = [...Reflect.get(wire, "_listeners")].at(-1) as (event: { data: unknown }) => Promise<void>;
  const open = async (version: number, hz: number) => {
    await apply({ data: DidOpenTextDocumentMessage.type.notification({ textDocument: { uri, text: source(hz), version, languageId: "sparkdown" } }) });
    await Reflect.get(adapter, "_documentUpdates");
  };
  const close = () => apply({ data: DidCloseTextDocumentMessage.type.notification({ textDocument: { uri } }) });
  const compile = async () => {
    const program = await adapter.compile(root, true);
    await settle(12);
    return program;
  };
  player.controller.registerProtocolHandlers();
  await compile();
  await player.select(1, root);
  sendProtocolMessage(ConfigureDefinitionPreview.notification({ visible: true, followsCursor: false, playInspectorAudio: true }));
  const press = (version: number) => sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri, line: 1, sourceVersion: version }));
  const pitch = () => player.controller._inspectors.get("synth").state?.audio?.pitch?.[0];
  const ready = (hz: number) => vi.waitFor(() => expect(pitch()).toBe(hz), { timeout: 4000 });
  const dispose = async () => { await settle(120); player.dispose(); };
  return { player, adapter, apply, compile, open, close, press, pitch, ready, dispose };
}

it("records the loaded file's revision when a watched creation finishes after the editor closed", async () => {
  const f = await setup();
  const started = gate(), release = gate();
  try {
    await f.open(7, 770);
    Object.assign(f.adapter, { getFileText: async () => { started.release(); await release.wait; return source(330); } });
    const creating = f.adapter.createFile(uri);
    await started.wait;
    await f.close();
    release.release();
    await creating;
    const program = await f.compile();
    expect([f.adapter.sourceVersion(uri), program?.scripts[uri]]).toEqual([1, 1]);
    expect(await f.adapter.inspectDefinition("synth", { uri, line: 1, sourceVersion: 1 })).toBeTruthy();
  } finally { release.release(); await f.dispose(); }
}, 20000);

it("inspects a closed successor at the revision its ordered deletion and creation installed", async () => {
  const f = await setup();
  try {
    Object.assign(f.adapter, { getFileText: async () => source(880), getFileVersion: async () => 3 });
    await f.apply({ data: DidChangeWatchedFilesMessage.type.notification({ changes: [
      { uri, type: FileChangeType.Deleted }, { uri, type: FileChangeType.Created },
    ] }) });
    const program = await f.compile();
    expect([f.adapter.sourceVersion(uri), program?.scripts[uri]]).toEqual([3, 3]);
    f.press(3);
    await f.ready(880);
  } finally { await f.dispose(); }
}, 20000);

it("does not publish a refresh that ran against a script closed and reopened before its reply", async () => {
  const f = await setup();
  try {
    await f.open(2, 770);
    await f.compile();
    f.press(2);
    await f.ready(770);
    const synth = f.player.controller._inspectors.get("synth");
    const held = holdInspection(f.player);
    try {
      const refreshing = synth.select(synth.selection, true);
      await held.reached;
      const shown = vi.spyOn(synth as unknown as { show: (state: unknown) => void }, "show");
      await f.close();
      await f.open(1, 880);
      await f.adapter.changeTextDocument({ textDocument: { uri, version: 2 }, contentChanges: [{ text: source(880) }] });
      await Reflect.get(f.adapter, "_documentUpdates");
      held.release();
      await refreshing;
      const pitches = shown.mock.calls.map(([state]) => (state as { audio?: { pitch?: number[] } } | null)?.audio?.pitch?.[0]).filter((hz) => hz != null);
      expect(pitches).not.toContain(770);
    } finally { held.restore(); }
  } finally { await f.dispose(); }
}, 20000);

it("retires a pending command when its script is closed, even if the revision recurs before the reply", async () => {
  const f = await setup();
  try {
    await f.open(2, 770);
    await f.compile();
    const held = holdInspection(f.player);
    try {
      f.press(2);
      await held.reached;
      const record = f.player.controller._inspectors.get("synth").commands[0]!;
      await f.close();
      await f.open(1, 330);
      await f.adapter.changeTextDocument({ textDocument: { uri, version: 2 }, contentChanges: [{ text: source(880) }] });
      await Reflect.get(f.adapter, "_documentUpdates");
      held.release();
      await vi.waitFor(() => expect(record.state).not.toBe("pending"));
      expect(record.state).toBe("retired");
    } finally { held.restore(); }
  } finally { await f.dispose(); }
}, 20000);
