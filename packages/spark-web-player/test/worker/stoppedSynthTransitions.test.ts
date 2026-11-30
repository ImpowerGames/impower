import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureSynthPreview, EditSynthInPreview } from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/CompileProgramMessage";
import { InspectSynthMessage, synthLookupResult, type InspectSynthResponse } from "@impower/sparkdown/src/compiler/classes/messages/InspectSynthMessage";
import { expect, it, vi } from "vitest";
import type AudioManager from "../../src/app/managers/AudioManager";
import { installWorkspaceWorker } from "../../src/main/workers/installWorkspaceWorker";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";
import { createStandInAudio } from "./standInAudio";

vi.mock("../../src/main/workers/workspace.worker", () => ({ default: "" }));

type Player = Awaited<ReturnType<typeof createPlayerHarness>>;
type Point = { uri: string; line: number };
const held = { file: MAIN_URI, line: 1 };
const dialogue = "scene start\n  The harbor is quiet.\nend\n";
const definitions = `define parent_voice as synth with
  pitch = { frequency = 330 }
end
define ripple as parent_voice with
  volume = 0.7
end
`;
const palette = "file:///palette/palette.sd";
const selected = { uri: MAIN_URI, line: 7 };
const decoy = "define decoy as synth with\n  pitch = { frequency = 880 }\nend\n";

const latch = () => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
};

const wire = (player: Player, followsCursor: boolean, initialLine = held.line) => {
  const lookup = async (point: Point) => {
    return synthLookupResult(await player.page.sendRequest(InspectSynthMessage, point));
  };
  const compile = vi.fn(async ({ textDocument }: { textDocument: { uri: string } }) => {
    const result = await player.page.sendRequest(CompileProgramMessage.type, { textDocument, startFrom: held });
    result.program.version = player.version();
    await player.controller.handleCompiledProgram({ params: result });
  });
  player.controller.registerProtocolHandlers();
  Object.assign(player.workspace, { inspectSynth: lookup, compileTextDocument: compile });
  const show = (visible: boolean) => sendProtocolMessage(ConfigureSynthPreview.notification({
    visible, followsCursor, playInspectorAudio: true, caret: { uri: MAIN_URI, line: initialLine },
  }));
  show(true);
  return { lookup, compile, show };
};

const wireAdapter = (player: Player, followsCursor: boolean) => {
  const { compile, show } = wire(player, followsCursor);
  vi.stubGlobal("Worker", class { postMessage() {} addEventListener() {} removeEventListener() {} });
  vi.stubGlobal("URL", class extends URL { static override createObjectURL() { return "blob:test"; } });
  const adapter = (() => {
    try {
      return installWorkspaceWorker(player.page, Promise.resolve()).workspace;
    } finally {
      vi.unstubAllGlobals();
    }
  })();
  Object.assign(adapter, {
    compilerReady: async () => {},
    gameLink: player.link,
    _compilerChannelConnection: player.page,
  });
  const documentVersion = vi.fn(adapter.textDocumentVersion.bind(adapter));
  Object.assign(player.workspace, {
    inspectSynth: adapter.inspectSynth.bind(adapter),
    selectTextDocument: adapter.selectTextDocument.bind(adapter),
    textDocumentVersion: documentVersion,
  });
  const versions = Reflect.get(adapter, "_documentVersions") as Map<string, number>;
  versions.set(MAIN_URI, 1);
  versions.set(palette, 1);
  const edit = async (...contentChanges: Parameters<Player["edit"]>[0]) => {
    const version = await player.edit(contentChanges);
    versions.set(MAIN_URI, version);
    sendProtocolMessage(DidChangeTextDocumentMessage.type.notification({
      textDocument: { uri: MAIN_URI, version }, contentChanges,
    }));
  };
  return { compile: (uri = MAIN_URI) => compile({ textDocument: { uri } }), compileTextDocument: compile, show, edit, documentVersion };
};

const holdInspection = (player: Player, count = 1) => {
  const held = latch();
  const reached = latch();
  const request = player.link.request.bind(player.link);
  const responses: InspectSynthResponse[] = [];
  const spy = vi.spyOn(player.link, "request").mockImplementation(async (method, params) => {
    const response = await request(method, params);
    if (method === InspectSynthMessage) {
      responses.push(response as InspectSynthResponse);
      if (responses.length <= count) {
        if (responses.length === count) reached.release();
        await held.promise;
      }
    }
    return response;
  });
  return { reached: reached.promise, release: held.release, responses, restore: () => spy.mockRestore() };
};

const openStory = async () => {
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: dialogue + definitions }, { uri: palette, text: dialogue }],
    startFrom: held,
  });
  window.requestAnimationFrame ??= callback => window.setTimeout(() => callback(performance.now()), 0);
  await player.compile();
  await player.select(held.line);
  return player;
};

it("runs the latest compiled program during a delayed inspection", async () => {
  const player = await openStory();
  const { compile, edit } = wireAdapter(player, false);
  const controller = player.controller;
  try {
    sendProtocolMessage(EditSynthInPreview.notification(selected));
    await vi.waitFor(() => expect(controller._synth.state?.audio?.pitch[0]).toBe(330));
    const at = { line: 6, character: 0 };
    await edit({ range: { start: at, end: at }, text: decoy });
    const inspection = holdInspection(player);
    const compiling = compile();
    try {
      await inspection.reached;
      await compile(palette);
      await controller.run();
      expect(player.workerState.gameState.running?.program.scripts[MAIN_URI]).toBe(2);
    } finally {
      inspection.release();
      await compiling;
      inspection.restore();
    }
  } finally {
    player.dispose();
  }
}, 120_000);

it("keeps a newer caret synth when the original Stop lookup returns late", async () => {
  const player = await openStory();
  const { compile, edit } = wireAdapter(player, true);
  const controller = player.controller;
  try {
    await controller.run();
    expect(player.workerState.gameState.running?.program.scripts[MAIN_URI]).toBe(1);
    await player.select(selected.line);
    const inspection = holdInspection(player);
    const stopping = controller.stop();
    try {
      await inspection.reached;
      await edit({ text: dialogue + definitions.replace("330", "660") });
      await compile(palette);
      await compile();
      await vi.waitFor(() => expect(controller._synth.state?.audio?.pitch[0]).toBe(660));
      inspection.release();
      await stopping;
      await settle();
      expect(controller._synth.state?.target).toMatchObject({ name: "ripple", version: 2 });
      expect(controller._synth.state?.audio?.pitch[0]).toBe(660);
    } finally {
      inspection.release();
      inspection.restore();
    }
  } finally {
    player.dispose();
  }
}, 120_000);

it.each(["full", "ranged"])("clears a first explicit request after a %s declaration replacement", async (kind) => {
  const player = await openStory();
  const { compile, edit } = wireAdapter(player, false);
  const inspection = holdInspection(player);
  try {
    sendProtocolMessage(EditSynthInPreview.notification(selected));
    await inspection.reached;
    await compile(palette);
    if (kind === "full") {
      await edit({ text: dialogue + definitions.slice(0, definitions.indexOf("define ripple")) + decoy });
    } else {
      const oldLines = definitions.split("\n").slice(3);
      const newLines = decoy.split("\n");
      const replaceLine = (line: number, before: string, text: string) => ({
        range: { start: { line, character: 0 }, end: { line, character: before.length } },
        text,
      });
      await edit(
        replaceLine(7, oldLines[1]!, newLines[1]!),
        replaceLine(6, oldLines[0]!, newLines[0]!),
      );
    }
    await compile();
    inspection.release();
    await settle();
    expect(player.controller._synth.state).toBeNull();
    expect(player.controller.getGameState().shownBeatDescription?.words).toBe("The harbor is quiet.");
  } finally {
    inspection.release();
    inspection.restore();
    player.dispose();
  }
}, 120_000);

it.each([false, true])("finishes an initial explicit request after an edit below the declaration (other request pending: %s)", async (otherPending) => {
  const text = definitions + dialogue;
  const startFrom = { file: MAIN_URI, line: 7 };
  const player = await createPlayerHarness({ files: [{ uri: MAIN_URI, text }], startFrom });
  try {
    await player.compile();
    await player.select(startFrom.line);
    const { edit } = wireAdapter(player, false);
    const inspection = holdInspection(player, otherPending ? 2 : 1);
    try {
      sendProtocolMessage(EditSynthInPreview.notification({ uri: MAIN_URI, line: 4, sourceVersion: 1 }));
      if (otherPending) sendProtocolMessage(EditSynthInPreview.notification({ uri: palette, line: 1, sourceVersion: 0 }));
      await inspection.reached;
      const start = { line: 7, character: 2 };
      const end = { line: 7, character: "  The harbor is quiet.".length };
      await edit({ range: { start, end }, text: "The harbor is open." });
      const params = await player.page.sendRequest(CompileProgramMessage.type, { textDocument: { uri: MAIN_URI }, startFrom });
      await player.controller.handleCompiledProgram({ params });
      inspection.release();
      await vi.waitFor(() => {
        expect(player.controller._synth.state?.target).toMatchObject({ name: "ripple", version: 2 });
        expect(player.controller._synth.state?.audio?.pitch[0]).toBe(330);
      });
      expect(player.controller.getGameState().shownBeatDescription?.words).toBe("The harbor is open.");
    } finally {
      inspection.release();
      inspection.restore();
    }
  } finally {
    player.dispose();
  }
}, 120_000);

it("rejects a queued Edit Synth point from a replaced source version", async () => {
  const player = await openStory();
  const { edit, compile } = wireAdapter(player, false);
  const controller = player.controller;
  try {
    await edit({ text: dialogue + definitions.slice(0, definitions.indexOf("define ripple")) + decoy });
    await compile();
    const inspect = vi.spyOn(controller, "editSynthInPreview");
    sendProtocolMessage(EditSynthInPreview.notification({ ...selected, sourceVersion: 1 }));
    await inspect.mock.results[0]?.value;
    expect(controller._synth.state).toBeNull();
    expect(controller.getGameState().shownBeatDescription?.words).toBe("The harbor is quiet.");
    sendProtocolMessage(EditSynthInPreview.notification({ ...selected, sourceVersion: 2 }));
    await vi.waitFor(() => expect(controller._synth.state?.audio?.pitch[0]).toBe(880));
  } finally {
    player.dispose();
  }
}, 120_000);

it("does not retry a stale Edit Synth command after a subsequent disjoint edit", async () => {
  const player = await openStory();
  const { edit, compile, documentVersion } = wireAdapter(player, false);
  documentVersion.mockReturnValueOnce(undefined);
  const controller = player.controller;
  const command = vi.spyOn(controller, "editSynthInPreview");
  try {
    await edit({ text: dialogue + definitions.slice(0, definitions.indexOf("define ripple")) + decoy });
    await compile();
    const inspection = holdInspection(player);
    try {
      sendProtocolMessage(EditSynthInPreview.notification({ ...selected, sourceVersion: 1 }));
      await inspection.reached;
      const line = { line: 9, character: 0 };
      await edit({ range: { start: line, end: line }, text: "scene later\n  Later dialogue.\nend\n" });
      await compile();
      inspection.release();
      await command.mock.results[0]?.value;
      await settle();
      expect(controller._synth.state).toBeNull();
      expect(controller.getGameState().shownBeatDescription?.words).toBe("The harbor is quiet.");
    } finally {
      inspection.release();
      inspection.restore();
    }
    sendProtocolMessage(EditSynthInPreview.notification({ ...selected, sourceVersion: 3 }));
    await vi.waitFor(() => expect(controller._synth.state?.audio?.pitch[0]).toBe(880));
  } finally {
    player.dispose();
  }
}, 120_000);

it("keeps the accepted synth while an unregistered host revision is rejected by the compiler", async () => {
  const player = await openStory();
  const { documentVersion } = wireAdapter(player, false);
  const controller = player.controller;
  try {
    sendProtocolMessage(EditSynthInPreview.notification({ ...selected, sourceVersion: 1 }));
    await vi.waitFor(() => expect(controller._synth.state?.audio?.pitch[0]).toBe(330));
    const command = vi.spyOn(controller, "editSynthInPreview");
    const inspection = holdInspection(player);
    documentVersion.mockReturnValue(undefined);
    sendProtocolMessage(EditSynthInPreview.notification({ uri: MAIN_URI, line: 4, sourceVersion: 0 }));
    try {
      await inspection.reached;
      expect.soft(controller._synth.state?.audio?.pitch[0]).toBe(330);
    } finally {
      inspection.release();
      await command.mock.results[0]?.value;
      inspection.restore();
    }
    expect(controller._synth.state?.audio?.pitch[0]).toBe(330);
    sendProtocolMessage(EditSynthInPreview.notification({ uri: MAIN_URI, line: 4, sourceVersion: 1 }));
    await vi.waitFor(() => {
      expect(controller._synth.state?.target.name).toBe("parent_voice");
      expect(controller._synth.state?.audio?.pitch[0]).toBe(330);
    });
    controller.backFromSynth();
    expect(controller.getGameState().shownBeatDescription?.words).toBe("The harbor is quiet.");
  } finally {
    player.dispose();
  }
}, 120_000);

it.each(["available", "unavailable"])("opens a pending current synth after a stale command is rejected with the local version %s", async (mirror) => {
  const player = await openStory();
  const { edit, compile, documentVersion } = wireAdapter(player, false);
  const controller = player.controller;
  try {
    await edit({ text: dialogue + definitions.replace("330", "660") });
    await compile();
    if (mirror === "unavailable") documentVersion.mockReturnValue(undefined);
    const command = vi.spyOn(controller, "editSynthInPreview");
    const inspection = holdInspection(player);
    try {
      sendProtocolMessage(EditSynthInPreview.notification({ ...selected, sourceVersion: 2 }));
      await inspection.reached;
      expect(inspection.responses[0]?.target).toMatchObject({
        name: "ripple", version: 2, synth: { pitch: { frequency: 660 } },
      });
      sendProtocolMessage(EditSynthInPreview.notification({ ...selected, sourceVersion: 1 }));
      await command.mock.results[1]?.value;
      expect(inspection.responses[1]).toMatchObject({ rejected: true });
      expect(controller._synth.state).toBeNull();
      inspection.release();
      await command.mock.results[0]?.value;
      await vi.waitFor(() => expect(controller._synth.state?.audio?.pitch[0]).toBe(660));
    } finally {
      inspection.release();
      inspection.restore();
    }
  } finally {
    player.dispose();
  }
}, 120_000);

it("keeps the newer valid explicit selection when the older valid reply arrives last", async () => {
  const player = await openStory();
  wireAdapter(player, false);
  const controller = player.controller;
  const command = vi.spyOn(controller, "editSynthInPreview");
  const inspection = holdInspection(player);
  try {
    sendProtocolMessage(EditSynthInPreview.notification({ uri: MAIN_URI, line: 4, sourceVersion: 1 }));
    await inspection.reached;
    expect(inspection.responses[0]?.target?.name).toBe("parent_voice");
    sendProtocolMessage(EditSynthInPreview.notification({ ...selected, sourceVersion: 1 }));
    await command.mock.results[1]?.value;
    await vi.waitFor(() => expect(controller._synth.state?.audio?.pitch[0]).toBe(330));
    expect(inspection.responses[1]?.target?.name).toBe("ripple");
    inspection.release();
    await command.mock.results[0]?.value;
    expect(controller._synth.state?.target.name).toBe("ripple");
  } finally {
    inspection.release();
    inspection.restore();
    player.dispose();
  }
}, 120_000);

it("cancels both pending explicit selections on Back", async () => {
  const player = await openStory();
  wireAdapter(player, false);
  const controller = player.controller;
  try {
    sendProtocolMessage(EditSynthInPreview.notification({ ...selected, sourceVersion: 1 }));
    await vi.waitFor(() => expect(controller._synth.state?.audio?.pitch[0]).toBe(330));
    const command = vi.spyOn(controller, "editSynthInPreview");
    const inspection = holdInspection(player, 2);
    try {
      sendProtocolMessage(EditSynthInPreview.notification({ uri: MAIN_URI, line: 4, sourceVersion: 1 }));
      sendProtocolMessage(EditSynthInPreview.notification({ ...selected, sourceVersion: 1 }));
      await inspection.reached;
      expect(inspection.responses.map(response => response.target?.name)).toEqual(["parent_voice", "ripple"]);
      controller.backFromSynth();
      inspection.release();
      await Promise.all(command.mock.results.map(result => result.value));
      expect(controller._synth.state).toBeNull();
      expect(controller.getGameState().shownBeatDescription?.words).toBe("The harbor is quiet.");
    } finally {
      inspection.release();
      inspection.restore();
    }
  } finally {
    player.dispose();
  }
}, 120_000);

const update = async (player: Player, ...contentChanges: Parameters<Player["edit"]>[0]) => {
  const version = await player.edit(contentChanges);
  const params = { textDocument: { uri: MAIN_URI, version }, contentChanges };
  sendProtocolMessage(DidChangeTextDocumentMessage.type.notification(params));
};

it("keeps the newest runnable revision after an older inspection completes", async () => {
  const player = await createPlayerHarness({ files: [{ uri: MAIN_URI, text: dialogue + definitions }], startFrom: held });
  const delayed = latch();
  const started = latch();
  let holdNext = false;
  try {
    await player.compile();
    await player.select(held.line);
    const { lookup, compile, show } = wire(player, false);
    Object.assign(player.workspace, { inspectSynth: async (point: Point) => {
      const result = await lookup(point);
      if (holdNext) {
        holdNext = false;
        started.release();
        await delayed.promise;
      }
      return result;
    } });
    sendProtocolMessage(EditSynthInPreview.notification({ uri: MAIN_URI, line: 7 }));
    await vi.waitFor(() => expect(player.controller._synth.state?.audio?.pitch[0]).toBe(330));
    holdNext = true;
    await update(player, { text: dialogue.replace("quiet", "busy") + definitions });
    const older = compile({ textDocument: { uri: MAIN_URI } });
    await started.promise;
    show(false);
    await update(player, { text: dialogue.replace("quiet", "open") + definitions });
    await compile({ textDocument: { uri: MAIN_URI } });
    delayed.release();
    await older;
    show(true);
    await settle();
    expect.soft(player.controller.getGameState()).toMatchObject({
      programVersion: 3, shownBeatDescription: { words: "The harbor is open." },
    });
    expect(await player.controller.startGameAndApp()).toBe(true);
  } finally {
    delayed.release();
    player.dispose();
  }
}, 120_000);

it("retains the explicit synth after an incremental insertion and declines a different full-buffer selection", async () => {
  const player = await createPlayerHarness({ files: [{ uri: MAIN_URI, text: dialogue + definitions }], startFrom: held });
  try {
    await player.compile();
    await player.select(held.line);
    const { compile, lookup } = wire(player, false);
    sendProtocolMessage(EditSynthInPreview.notification({ uri: MAIN_URI, line: 7 }));
    await vi.waitFor(() => expect(player.controller._synth.state?.audio?.pitch[0]).toBe(330));

    const at = { line: 6, character: 0 };
    await update(player, { range: { start: at, end: at }, text: decoy });
    await compile({ textDocument: { uri: MAIN_URI } });
    await vi.waitFor(() => {
      expect(player.controller._synth.state).toMatchObject({ explicit: true, target: { name: "ripple" } });
      expect(player.controller._synth.state?.audio?.pitch[0]).toBe(330);
    });
    await update(player, { text: dialogue + definitions + decoy });
    await compile({ textDocument: { uri: MAIN_URI } });
    expect(await lookup({ uri: MAIN_URI, line: 10 })).toMatchObject({ name: "decoy" });
    expect(player.controller._synth.state).toBeNull();
    expect(player.controller.getGameState().shownBeatDescription?.words).toBe("The harbor is quiet.");
  } finally {
    player.dispose();
  }
}, 120_000);

it.each([{ name: "parent_voice", line: 1 }, { name: "ripple", line: 4 }])(
  "resolves the uncompiled external synth $name when stopping a game", async ({ name, line }) => {
    const player = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: dialogue }, { uri: palette, text: definitions + dialogue }],
      startFrom: held,
    });
    try {
      const { program } = await player.compile();
      expect(program.scripts).not.toHaveProperty([palette]);
      window.requestAnimationFrame ??= (callback) => window.setTimeout(() => callback(performance.now()), 0);
      await player.select(held.line);
      const { compileTextDocument } = wireAdapter(player, true);
      expect(await player.controller.startGameAndApp()).toBe(true);
      await player.select(line, palette);
      expect(player.controller.getGameState().inspectingSynth).toBeUndefined();
      await player.controller.stop();
      expect(compileTextDocument.mock.calls).toEqual([[{ textDocument: { uri: palette } }]]);
      await vi.waitFor(() => {
        expect(player.controller._synth.state?.target).toMatchObject({ name, uri: palette });
        expect(player.controller._synth.state?.audio?.pitch[0]).toBe(330);
      });
    } finally {
      player.dispose();
    }
  }, 120_000,
);

it("keeps the same loop audible through consecutive dialogue beats", async () => {
  const text = 'define theme as audio with\n  src = "https://example.com/theme.mp3"\nend\n' +
    "scene start\n  ((play music theme))\n  First line.\n  Second line.\nend\n";
  const audio = createStandInAudio({ timed: true, fadeTails: true });
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text }], startFrom: { file: MAIN_URI, line: 5 }, audio, manualClock: true,
  });
  const delayed = latch();
  const started = latch();
  try {
    await player.compile();
    await player.select(5);
    const { lookup } = wire(player, true, 5);
    Object.assign(player.workspace, { inspectSynth: async (point: Point) => {
      const result = await lookup(point);
      if (point.line === 6) {
        started.release();
        await delayed.promise;
      }
      return result;
    } });
    await player.controller.handleSetPlayAudio({ id: 1, params: { enabled: true } });
    await player.tick(50, 2);
    await vi.waitFor(() => expect(audio.sounding()).toEqual(["audio.theme"]));
    const source = audio.sourcesOf("audio.theme").at(-1)!;
    const mixer: AudioManager = player.controller._app.audio;
    const setOutput = mixer.setOutputOpen.bind(mixer);
    const audible: boolean[] = [];
    vi.spyOn(mixer, "setOutputOpen").mockImplementation(open => {
      setOutput(open);
      audible.push(source.sounding);
    });
    const { previewed } = await player.selectWithoutWaiting(6);
    await started.promise;
    await player.tick(50, 4);
    expect.soft(audio.sounding()).toEqual(["audio.theme"]);
    expect(player.controller.getGameState().shownBeatDescription?.words).toBe("First line.");
    delayed.release();
    await previewed;
    expect(player.controller.getGameState().shownBeatDescription?.words).toBe("Second line.");
    expect(audio.sourcesOf("audio.theme")).toEqual([source]);
    expect(source.sounding).toBe(true);
    expect(audible.length).toBeGreaterThan(0);
    expect(audible).not.toContain(false);
  } finally {
    delayed.release();
    player.dispose();
  }
}, 120_000);
