import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureDefinitionPreview, EditDefinitionInPreview } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/CompileProgramMessage";
import { InspectDefinitionMessage } from "@impower/sparkdown/src/compiler/classes/messages/InspectDefinitionMessage";
import { UpdateCompilerDocumentMessage } from "@impower/sparkdown/src/compiler/classes/messages/UpdateCompilerDocumentMessage";
import { expect, it, vi } from "vitest";
import { createPlayerHarness, LoopbackConnection, settle } from "./playerHarness";
import { holdInspection, installWorkspaceAdapter } from "./workspaceAdapter";

vi.mock("../../src/main/workers/workspace.worker", () => ({ default: "" }));

const owner = "file:///library/dock.sd";
const child = "file:///library/voices/percussion.sd";
const other = "file:///elsewhere/other.sd";
const main = "scene start\n  We wait.\n  We sail.\nend\ndefine reed as synth with\n  pitch = { frequency = 320 }\nend\n";
const voice = "define flute as reed with\n  volume = 0.7\nend\n";
const start = { file: owner, line: 1 };
const below = (version: number) => {
  const at = { line: 3, character: 0 };
  return { textDocument: { uri: child, version }, contentChanges: [{ range: { start: at, end: at }, text: "\n" }] };
};

async function open() {
  const player = await createPlayerHarness({
    files: [{ uri: owner, text: main }, { uri: child, text: voice }, { uri: other, text: "scene elsewhere\n  Away.\nend\n" }],
    startFrom: start,
  });
  window.requestAnimationFrame ??= cb => window.setTimeout(() => cb(performance.now()), 0);
  const { controller } = player;
  const rawCompile = (uri = owner) => player.page.sendRequest(CompileProgramMessage.type, { textDocument: { uri }, startFrom: start });
  const compile = async (uri = owner) => {
    const params = await rawCompile(uri);
    await controller.handleCompiledProgram({ params });
    return params.program;
  };
  expect((await compile()).scripts[child]).toBe(1);
  await player.select(1, owner);
  const { adapter, versions } = installWorkspaceAdapter(player, new LoopbackConnection());
  versions.set(owner, 1);
  versions.set(child, 1);
  versions.set(other, 1);
  Object.assign(player.workspace, {
    inspectDefinition: adapter.inspectDefinition.bind(adapter),
    sourceVersion: adapter.sourceVersion.bind(adapter),
    sourceGeneration: adapter.sourceGeneration.bind(adapter),
    compileTextDocument: ({textDocument}: {textDocument: {uri: string}}) => compile(textDocument.uri),
  });
  controller.registerProtocolHandlers();
  window.addEventListener("blur", controller._inspectors.get("synth").blur);
  window.addEventListener("focus", controller._inspectors.get("synth").focus);
  sendProtocolMessage(ConfigureDefinitionPreview.notification({ visible: true, followsCursor: false, playInspectorAudio: true }));
  const command = (version = 1, uri = child, line = 1) =>
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri, line, sourceVersion: version }));
  const notice = (params: ReturnType<typeof below>) => sendProtocolMessage(DidChangeTextDocumentMessage.type.notification(params));
  const update = async (params: ReturnType<typeof below>) => {
    versions.set(params.textDocument.uri, params.textDocument.version);
    await player.page.sendRequest(UpdateCompilerDocumentMessage.type, params);
  };
  const edit = async (version: number) => {
    const params = below(version);
    notice(params);
    await update(params);
  };
  const pressed = vi.spyOn(controller, "editDefinitionInPreview");
  const record = () => controller._inspectors.get("synth").commands[0];
  const target = () => controller._inspectors.get("synth").state?.target?.name;
  const audio = () => controller._inspectors.get("synth").state?.audio?.pitch[0];
  const words = () => controller.getGameState().shownBeatDescription?.words;
  return { player, controller, adapter, versions, command, compile, rawCompile, notice, update, edit, pressed, record, target, audio, words };
}

it("opens the advanced Story command when the startup snapshot predates the buffered edit", async () => {
  const f = await open();
  try {
    f.command(2);
    await f.edit(2);
    await f.compile();
    await f.pressed.mock.results[0]!.value;
    await settle();
    expect(f.target()).toBe("flute");
  } finally {
    f.player.dispose();
  }
}, 30000);

it.each(["blur then edit", "edit then blur"])("keeps a pending command interrupted through %s and a matching compile", async order => {
  const f = await open();
  const held = holdInspection(f.player);
  try {
    f.command();
    await held.reached;
    if (order === "blur then edit") window.dispatchEvent(new Event("blur"));
    await f.edit(2);
    if (order === "edit then blur") window.dispatchEvent(new Event("blur"));
    held.release();
    await f.compile();
    await settle();
    const beforeFocus = { target: f.target(), pitch: f.audio() };
    window.dispatchEvent(new Event("focus"));
    await f.pressed.mock.results[0]!.value;
    await vi.waitFor(() => expect(f.audio()).toBe(320));
    expect(beforeFocus.target).toBeUndefined();
  } finally {
    held.restore();
    f.player.dispose();
  }
}, 30000);

it("loads the new held dialogue after Back retires the inspection the compile was awaiting", async () => {
  const f = await open();
  const held = holdInspection(f.player);
  let loading: Promise<void> | undefined;
  try {
    expect(f.words()).toBe("We wait.");
    f.command();
    await held.reached;
    const record = f.record();
    const update = { textDocument: { uri: owner, version: 2 }, contentChanges: [{ text: main.replace("We wait.", "We arrived.") }] };
    sendProtocolMessage(DidChangeTextDocumentMessage.type.notification(update));
    f.versions.set(owner, 2);
    await f.player.page.sendRequest(UpdateCompilerDocumentMessage.type, update);
    const params = await f.rawCompile();
    expect(params.program.scripts[owner]).toBe(2);
    let loaded = false;
    loading = f.controller.handleCompiledProgram({ params }).then(() => { loaded = true; });
    f.controller.backFromInspector();
    await f.pressed.mock.results[0]!.value;
    await settle(45);
    const beforeRelease = { record: record.state, loaded, words: f.words() };
    held.release();
    await loading;
    await vi.waitFor(() => expect(f.words()).toBe("We arrived."));
    expect(beforeRelease).toEqual({ record: "retired", loaded: true, words: "We arrived." });
  } finally {
    held.restore();
    await loading;
    f.player.dispose();
  }
}, 30000);

it("keeps the load behind the one in-flight lookup across blur and focus, without a second lookup", async () => {
  const f = await open();
  const permits: (() => void)[] = [];
  let inspections = 0;
  const request = f.player.link.request.bind(f.player.link);
  const gate = vi.spyOn(f.player.link, "request").mockImplementation(async (type, params) => {
    if (type === InspectDefinitionMessage) inspections += 1;
    const response = await request(type, params);
    if (type === InspectDefinitionMessage && permits.length < 1) await new Promise<void>(resolve => permits.push(resolve));
    return response;
  });
  let load: Promise<void> | undefined;
  try {
    f.command();
    await vi.waitFor(() => expect(permits).toHaveLength(1));
    const params = await f.rawCompile();
    let loaded = false;
    load = f.controller.handleCompiledProgram({ params }).then(() => { loaded = true; });
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    await settle(45);
    expect(inspections).toBe(1);
    const beforeLiveReply = { loaded, state: f.record()?.state, target: f.target() };
    permits[0]!();
    await load;
    await f.pressed.mock.results[0]!.value;
    expect(beforeLiveReply).toMatchObject({ loaded: false, state: "pending", target: undefined });
    expect(f.target()).toBe("flute");
  } finally {
    permits.forEach(release => release());
    gate.mockRestore();
    await load;
    f.player.dispose();
  }
}, 30000);

it("re-runs rather than strands a parked command when its own edit compiles before the edit's notice", async () => {
  const f = await open();
  const held = holdInspection(f.player);
  try {
    f.command();
    await held.reached;
    const record = f.record()!;
    await f.update(below(2));
    held.release();
    await settle();
    expect(record).toMatchObject({ state: "pending", parked: "source" });
    const program = await f.compile();
    expect(program.scripts[child]).toBe(2);
    expect(record).toMatchObject({ state: "pending", parked: "source" });
    f.notice(below(2));
    await vi.waitFor(() => expect(record.state).toBe("admitted"));
    await settle();
    expect(f.controller._inspectors.get("synth").commands).toEqual([]);
    expect(f.target()).toBe("flute");
  } finally {
    held.restore();
    f.player.dispose();
  }
}, 30000);

it("discards the old location after a closed file is replaced before a later ordinary edit", async () => {
  const f = await open();
  const held = holdInspection(f.player);
  const renamed = voice.replace("flute", "oboe");
  try {
    f.command();
    await held.reached;
    expect(held.responses[0]?.target?.name).toBe("flute");
    f.adapter.loadConfiguration({scriptFiles: "**/*.sd"});
    Reflect.get(f.adapter, "markProjectLoaded").call(f.adapter);
    await f.adapter.closeTextDocument({ textDocument: { uri: child } });
    Object.assign(f.adapter, {
      getFileText: async () => renamed, getFileSrc: async () => child,
      getFileVersion: async () => 2, getFileLanguageId: async () => "sparkdown",
    });
    const changed = await f.adapter.changeFile(child);
    expect(changed).toMatchObject({ uri: child, version: 2, text: renamed });
    held.release();
    await settle();
    await f.compile();
    await f.edit(3);
    await f.compile();
    await f.pressed.mock.results[0]!.value;
    await settle();
    expect(f.target()).toBeUndefined();
  } finally {
    held.restore();
    f.player.dispose();
  }
}, 30000);

it("survives coalesced edits and another root then uses the latest revision", async () => {
  const f = await open();
  const held = holdInspection(f.player);
  try {
    f.command();
    await held.reached;
    const record = f.record();
    await f.edit(2);
    await f.edit(3);
    expect((await f.compile(other)).scripts[child]).toBeUndefined();
    expect(f.target()).toBeUndefined();
    held.release();
    const program = await f.compile();
    expect(program.scripts[child]).toBe(3);
    await vi.waitFor(() => expect(f.audio()).toBe(320));
    expect(record.state).toBe("admitted");
    expect(f.controller._inspectors.get("synth").state.target.version).toBe(3);
  } finally {
    held.restore();
    f.player.dispose();
  }
}, 30000);

it.each(["active", "window", "source"].flatMap(state => ["delete", "run"].map(action => ({ state, action }))))(
  "$action during $state retires the intended records", async ({ state, action }) => {
    const f = await open();
    const held = holdInspection(f.player, 2);
    try {
      f.command();
      f.command(1, owner, 5);
      await held.reached;
      const [childRecord, ownerRecord] = [...f.controller._inspectors.get("synth").commands];
      if (state === "window") {
        window.dispatchEvent(new Event("blur"));
        held.release();
        await vi.waitFor(() => expect(childRecord.parked).toBe("window"));
      } else if (state === "source") {
        await f.edit(2);
        expect(childRecord.parked).toBe("source");
      }
      if (action === "run") {
        expect(await f.controller.startGameAndApp()).toBe(true);
      } else {
        Reflect.get(f.adapter, "markProjectLoaded").call(f.adapter);
        Reflect.get(f.adapter, "_watchedFiles").set(child, { uri: child, type: "script", version: f.versions.get(child) });
        await f.adapter.deleteFile(child);
      }
      expect(childRecord.state).toBe("retired");
      expect(ownerRecord.state).toBe(action === "run" ? "retired" : "pending");
      held.release();
      if (state === "window") window.dispatchEvent(new Event("focus"));
      await Promise.all(f.pressed.mock.results.map(entry => entry.value));
      expect(f.target()).toBe(action === "run" ? undefined : "reed");
    } finally {
      held.restore();
      f.player.dispose();
    }
  }, 30000,
);

it("updates the game after Back from an already visible inspector with a second command pending", async () => {
  const f = await open();
  f.command(1, owner, 5);
  await f.pressed.mock.results[0]!.value;
  await vi.waitFor(() => expect(f.audio()).toBe(320));
  expect(f.target()).toBe("reed");
  const held = holdInspection(f.player);
  let loading: Promise<void> | undefined;
  try {
    f.command();
    await held.reached;
    expect(f.controller._inspectors.get("synth").state.explicit).toBe(true);
    const update = { textDocument: { uri: owner, version: 2 }, contentChanges: [{ text: main.replace("We wait.", "We arrived.") }] };
    sendProtocolMessage(DidChangeTextDocumentMessage.type.notification(update));
    f.versions.set(owner, 2);
    await f.player.page.sendRequest(UpdateCompilerDocumentMessage.type, update);
    const params = await f.rawCompile();
    let loaded = false;
    loading = f.controller.handleCompiledProgram({ params }).then(() => { loaded = true; });
    f.controller.backFromInspector();
    await f.pressed.mock.results[1]!.value;
    await settle(45);
    const observed = { screen: f.target(), words: f.words(), loaded };
    held.release();
    await loading;
    await vi.waitFor(() => expect(f.words()).toBe("We arrived."));
    expect(observed.words).toBe("We arrived.");
  } finally {
    held.restore();
    await loading;
    f.player.dispose();
  }
}, 30000);

it("recompiles the held owner when an admitted child's only watched-file refresh is a child-only program", async () => {
  const f = await open();
  try {
    const standalone = await f.compile(child);
    expect(standalone.scripts[owner]).toBeUndefined();
    f.command();
    await f.pressed.mock.results[0]!.value;
    await vi.waitFor(() => expect(f.audio()).toBe(320));
    expect(f.target()).toBe("flute");
    f.adapter.loadConfiguration({scriptFiles: "**/*.sd"});
    Reflect.get(f.adapter, "markProjectLoaded").call(f.adapter);
    Object.assign(f.adapter, {
      getFileText: async () => main.replace("320", "690"), getFileSrc: async () => owner,
      getFileVersion: async () => 2, getFileLanguageId: async () => "sparkdown",
    });
    const requestOwner = vi.spyOn(f.player.workspace, "compileTextDocument");
    await f.adapter.compile(child, true);
    expect(Reflect.get(f.adapter, "_lastCompiledUri")).toBe(child);
    await f.adapter.changeFile(owner);
    await vi.waitFor(() => expect(f.audio()).toBe(690), { timeout: 8000 });
    expect(f.target()).toBe("flute");
    expect(requestOwner).toHaveBeenCalledWith({ textDocument: { uri: owner } });
  } finally {
    f.player.dispose();
  }
}, 30000);

it("processes an ordinary pair of coalesced edits using the adapter's own compiler scheduler", async () => {
  const f = await open();
  const held = holdInspection(f.player);
  try {
    f.command();
    await held.reached;
    for (const version of [2, 3]) {
      const params = below(version);
      f.notice(params);
      await f.adapter.changeTextDocument(params);
    }
    await vi.waitFor(() => expect(f.controller._inspectors.get("synth").state?.target?.version).toBe(3), {timeout: 6000});
    held.release();
    await f.pressed.mock.results[0]!.value;
    await vi.waitFor(() => expect(f.audio()).toBe(320));
  } finally {
    held.restore();
    f.player.dispose();
  }
}, 30000);
