import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureSynthPreview, EditSynthInPreview } from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/CompileProgramMessage";
import { InspectSynthMessage } from "@impower/sparkdown/src/compiler/classes/messages/InspectSynthMessage";
import { expect, it, vi } from "vitest";
import type AudioManager from "../../src/app/managers/AudioManager";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";
import { createStandInAudio } from "./standInAudio";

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

const latch = () => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
};

const wire = (player: Player, followsCursor: boolean, initialLine = held.line) => {
  const lookup = async (point: Point) => {
    const { target, needsCompilation } = await player.page.sendRequest(InspectSynthMessage, point);
    return needsCompilation ? "needs-compilation" as const : target;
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
  const decoy = "define decoy as synth with\n  pitch = { frequency = 880 }\nend\n";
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
      const { compile } = wire(player, true);
      expect(await player.controller.startGameAndApp()).toBe(true);
      await player.select(line, palette);
      expect(player.controller.getGameState().inspectingSynth).toBeUndefined();
      await player.controller.stop();
      expect(compile.mock.calls).toEqual([[{ textDocument: { uri: palette } }]]);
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
