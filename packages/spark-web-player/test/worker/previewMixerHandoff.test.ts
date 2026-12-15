import type { AudioPlayerUpdate } from "@impower/spark-engine/src/game/modules/audio/types/AudioPlayerUpdate";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureDefinitionPreview, EditDefinitionInPreview } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import { InspectDefinitionMessage, definitionLookupResult } from "@impower/sparkdown/src/compiler/classes/messages/InspectDefinitionMessage";
import { expect, it, vi } from "vitest";
import { DisplayPreviewMessage } from "../../src/main/workers/messages/DisplayPreviewMessage";
import { stubMedia } from "../ui/mediaStubs";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";
import { createStandInAudio } from "./standInAudio";

const outgoingKey = "audio.outgoing";
const continuingKey = "audio.continuing";

it.each([true, false])(
  "handles a due fade tail at an output handoff (previewing: %s)",
  async (previewing) => {
    const audio = createStandInAudio({ fadeTails: true });
    const manager = audio.attach({ previewing }, () => {});
    manager.setPlaysAudio(true);
    for (const key of [outgoingKey, continuingKey]) {
      await manager.loadAudioPlayer({ channel: "music", key, loop: true });
    }
    const update = (...updates: AudioPlayerUpdate[]) =>
      manager.updateAudioPlayers({ channel: "music", updates });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      manager.setOutputOpen(true);
      await update(
        { control: "start", key: outgoingKey, now: true },
        { control: "start", key: continuingKey, now: true },
      );
      const [outgoing] = audio.sourcesOf(outgoingKey);
      const [continuing] = audio.sourcesOf(continuingKey);
      expect(audio.sounding()).toEqual([outgoingKey, continuingKey]);

      manager.setOutputOpen(false);
      await update(
        { control: "stop", key: outgoingKey, now: true },
        { control: "stop", key: continuingKey, now: true },
        { control: "start", key: continuingKey, now: true },
      );
      expect(outgoing!.stopped).toBe(false);
      expect(audio.sounding()).toEqual([]);

      manager.setOutputOpen(true);
      expect.soft(audio.sounding(), "a due outgoing fade must stay isolated when stopped output reopens").toEqual(
        previewing ? [continuingKey] : [outgoingKey, continuingKey],
      );
      expect(continuing!.sounding).toBe(true);
      expect(audio.sourcesOf(continuingKey)).toEqual([continuing]);
      vi.advanceTimersByTime(16);
      expect(audio.sounding()).toEqual([continuingKey]);
    } finally {
      manager.onDispose();
      vi.useRealTimers();
    }
  },
);

it("retires a held source once when releasing stopped preview audio", async () => {
  const audio = createStandInAudio({ fadeTails: true });
  const manager = audio.attach({ previewing: true }, () => {});
  manager.setPlaysAudio(true);
  await manager.loadAudioPlayer({ channel: "music", key: outgoingKey, loop: true });
  const update = (...updates: AudioPlayerUpdate[]) =>
    manager.updateAudioPlayers({ channel: "music", updates });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    manager.setOutputOpen(true);
    manager.setNewSourcesHeld(true);
    await update({ control: "start", key: outgoingKey, now: true });
    const [source] = audio.sourcesOf(outgoingKey);
    const stop = vi.spyOn(source!, "stop");
    await update({ control: "stop", key: outgoingKey, now: true });
    manager.setNewSourcesHeld(false);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(source!.sounding).toBe(false);
    vi.advanceTimersByTime(75);
    expect(stop).toHaveBeenCalledTimes(1);
  } finally {
    manager.onDispose();
    vi.useRealTimers();
  }
});

const latch = () => {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
};

it("keeps the accepted movie's late fade-in audio route through synth inspection", async () => {
  const source = [
    "define intro as video with", '  src = "intro.webm"', "end", "scene start",
    "  Harbor still.", "  [[play intro using fade]]", "  After the movie.", "end",
    "define ripple as synth with", "  pitch = { frequency = 330 }", "end",
  ].join("\n");
  const audio = createStandInAudio({ timed: true });
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: source }],
    startFrom: { file: MAIN_URI, line: 5 },
    manualClock: true,
    audio,
  });
  const controller = player.controller;
  const fadeStarted = latch();
  const finishFade = latch();
  const lookupStarted = latch();
  const finishLookup = latch();
  const Animation = globalThis.Animation;
  const win = player.overlay.ownerDocument.defaultView!;
  win.requestAnimationFrame ??= callback => win.setTimeout(() => callback(performance.now()), 0);
  stubMedia(player.overlay);
  try {
    await player.compile();
    await player.select(5);
    controller.registerProtocolHandlers();
    Object.assign(player.workspace, { inspectDefinition: async (_type: string, point: { uri: string; line: number }) => {
      const result = definitionLookupResult(await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...point }));
      if (point.line === 9) {
        lookupStarted.release();
        await finishLookup.promise;
      }
      return result;
    } });
    const configure = (followsCursor: boolean) =>
      sendProtocolMessage(ConfigureDefinitionPreview.notification({
        visible: true, followsCursor, caret: { uri: MAIN_URI, line: 5 }, playInspectorAudio: true,
      }));
    configure(true);
    await settle();
    await controller.handleSetPlayAudio({ id: 1, params: { enabled: true } });
    vi.stubGlobal("Animation", class extends Animation {
      constructor(effect: KeyframeEffect) {
        super(effect);
        if (effect.target instanceof Element && effect.target.classList.contains("cutscene")) {
          Object.defineProperty(this, "finished", { value: finishFade.promise });
          fadeStarted.release();
        }
      }
      override commitStyles() {}
    });
    await controller.playBeat();
    await player.tick(50, 2);
    await fadeStarted.promise;
    const movie = player.overlay.querySelector<HTMLVideoElement>(".cutscene video")!;
    expect(movie.paused).toBe(true);
    const lookup = await player.selectWithoutWaiting(9);
    await lookupStarted.promise;
    finishFade.release();
    await vi.waitFor(() => expect(movie.paused).toBe(false));
    finishLookup.release();
    await lookup.previewed;
    await vi.waitFor(() => expect(controller._inspectors.get("synth").state?.audio?.pitch[0]).toBe(330));
    expect(audio.movieSounding(movie)).toBe(false);
    configure(false);
    expect(player.overlay.querySelector(".cutscene video")).toBe(movie);
    expect(movie.paused).toBe(false);
    expect(audio.movieSounding(movie), "the accepted fade must still have a route after inspection").toBe(true);
    await player.select(6);
    expect(movie.isConnected).toBe(false);
    expect(audio.movieSounding(movie)).toBe(false);
  } finally {
    finishFade.release();
    finishLookup.release();
    vi.unstubAllGlobals();
    player.dispose();
  }
}, 120_000);

it("retires a superseded replay and keeps an accepted movie until the preview changes beats", async () => {
  const script = [
    "define intro as video with", '  src = "intro.webm"', "end", "scene start",
    "  Harbor still.", "  [[play intro]]", "  After the movie.", "end",
    "define ripple as synth with", "  pitch = { frequency = 330 }", "end",
  ].join("\n");
  const audio = createStandInAudio({ timed: true });
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: script }],
    startFrom: { file: MAIN_URI, line: 4 },
    manualClock: true,
    audio,
  });
  const controller = player.controller;
  const configure = (visible: boolean, followsCursor: boolean) =>
    sendProtocolMessage(ConfigureDefinitionPreview.notification({
      visible, followsCursor, caret: { uri: MAIN_URI, line: 4 }, playInspectorAudio: true,
    }));
  const playAudio = (enabled: boolean) => controller.handleSetPlayAudio({ id: 1, params: { enabled } });
  const inspect = latch();
  const inspected = latch();
  const display = latch();
  const applied = latch();
  const currentMovie = () => player.overlay.querySelector<HTMLVideoElement>(".cutscene video");
  const win = player.overlay.ownerDocument.defaultView!;
  win.requestAnimationFrame ??= callback => win.setTimeout(() => callback(performance.now()), 0);
  stubMedia(player.overlay);
  try {
    await player.compile();
    await player.select(4);
    controller.registerProtocolHandlers();
    Object.assign(player.workspace, { sourceVersion: player.version, inspectDefinition: async (_type: string, point: { uri: string; line: number }) => {
      const result = definitionLookupResult(await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...point }));
      if (point.line === 5) {
        inspected.release();
        await inspect.promise;
      }
      return result;
    } });
    configure(true, true);
    await playAudio(true);
    await settle();
    const request = player.link.request.bind(player.link);
    const spy = vi.spyOn(player.link, "request").mockImplementation(async (method, args) => {
      const response = await request(method, args);
      if (method === DisplayPreviewMessage.type && (args as { playId?: number }).playId != null) {
        applied.release();
        await display.promise;
      }
      return response;
    });
    const pending = await player.selectWithoutWaiting(5);
    await inspected.promise;
    const playing = controller.playBeat();
    await applied.promise;
    await player.tick(100, 2);
    await vi.waitFor(() => expect(currentMovie()?.paused).toBe(false));
    const retired = currentMovie()!;
    expect(audio.movieSounding(retired)).toBe(false);
    expect(controller.getGameState().shownBeatDescription?.words).toBe("Harbor still.");

    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri: MAIN_URI, line: 9 }));
    await vi.waitFor(() => expect(controller._inspectors.get("synth").state?.audio?.pitch[0]).toBe(330));
    display.release();
    inspect.release();
    await Promise.all([pending.previewed, playing]);
    spy.mockRestore();
    configure(true, false);
    await settle();
    expect(controller.getGameState().shownBeatDescription?.words).toBe("Harbor still.");
    expect.soft(currentMovie()).toBeNull();
    expect.soft(retired.isConnected).toBe(false);
    expect.soft(retired.paused).toBe(true);
    expect.soft(retired.hasAttribute("src")).toBe(false);
    await player.tick(100, 12);
    expect(audio.movieSounding(retired)).toBe(false);

    await player.select(5);
    await controller.playBeat();
    await player.tick(100, 2);
    await vi.waitFor(() => expect(currentMovie()?.paused).toBe(false));
    const accepted = currentMovie()!;
    expect(accepted).not.toBe(retired);
    expect(audio.movieSounding(accepted)).toBe(true);
    const command = vi.spyOn(controller, "editDefinitionInPreview");
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri: MAIN_URI, line: 9, sourceVersion: player.version() }));
    await vi.waitFor(() => expect(controller._inspectors.get("synth").state?.audio?.pitch[0]).toBe(330));
    expect(audio.movieSounding(accepted)).toBe(false);
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri: MAIN_URI, line: 5, sourceVersion: player.version() - 1 }));
    await command.mock.results[1]?.value;
    expect.soft(controller._inspectors.get("synth").state?.target.name).toBe("ripple");
    expect.soft(audio.movieSounding(accepted), "an obsolete command cannot unmute the held movie").toBe(false);
    controller.backFromInspector();
    expect(currentMovie()).toBe(accepted);
    expect(audio.movieSounding(accepted)).toBe(true);
    configure(false, false);
    expect(audio.movieSounding(accepted)).toBe(false);
    configure(true, false);
    expect(audio.movieSounding(accepted)).toBe(true);
    await player.select(4);
    expect(controller.getGameState().shownBeatDescription?.words).toBe("Harbor still.");
    expect.soft(currentMovie()).toBeNull();
    expect.soft(accepted.isConnected).toBe(false);
    expect.soft(audio.movieSounding(accepted)).toBe(false);

    await player.select(5);
    await controller.playBeat();
    await player.tick(100, 2);
    await vi.waitFor(() => expect(currentMovie()?.paused).toBe(false));
    const fresh = currentMovie()!;
    expect(fresh).not.toBe(accepted);
    expect(audio.movieSounding(fresh)).toBe(true);
    await playAudio(false);
    expect(audio.movieSounding(fresh)).toBe(false);
  } finally {
    display.release();
    inspect.release();
    player.dispose();
  }
}, 120_000);
