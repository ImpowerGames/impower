import { applyBuiltinDefaults } from "@impower/sparkdown/src/compiler/utils/applyBuiltinDefaults";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { AudioInstruction } from "../../src/game/core/types/Instruction";
import type {
  AudioAssetCatalog,
  isSynth,
} from "../../src/game/modules/audio/catalog/AudioAssetCatalog";
import { AudioClockMessage } from "../../src/game/modules/audio/classes/messages/AudioClockMessage";
import { AudioReleasedMessage } from "../../src/game/modules/audio/classes/messages/AudioReleasedMessage";
import { AudioSampleRateMessage } from "../../src/game/modules/audio/classes/messages/AudioSampleRateMessage";
import type {
  AudioChannelPlanner,
  AudioState,
} from "../../src/game/modules/audio/plan/AudioChannelPlanner";
import type {
  AudioPlaybackTransport,
  AudioTransportHost,
} from "../../src/game/modules/audio/transport/AudioPlaybackTransport";
import type { AudioBuiltins } from "../../src/game/modules/audio/types/AudioBuiltins";
import type { AudioPlayerUpdate } from "../../src/game/modules/audio/types/AudioPlayerUpdate";
import type { LoadAudioPlayerParams } from "../../src/game/modules/audio/types/LoadAudioPlayerParams";
import { preludeContext } from "../harness/compilePrelude";

type CatalogModule = {
  AudioAssetCatalog: typeof AudioAssetCatalog;
  isSynth: typeof isSynth;
};

type PlannerModule = {
  AudioChannelPlanner: typeof AudioChannelPlanner;
};

type TransportModule = {
  AudioPlaybackTransport: typeof AudioPlaybackTransport;
};

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const AUDIO_SRC = path.resolve(TEST_DIR, "../../src/game/modules/audio");

const importCollaborator = async <T>(relFromAudio: string): Promise<T> => {
  const fullPath = path.join(AUDIO_SRC, relFromAudio);
  expect(fs.existsSync(fullPath)).toBe(true);
  const spec = `../../src/game/modules/audio/${relFromAudio.replace(/\.ts$/, "")}`;
  return (await import(spec)) as T;
};

const PRELUDE_SYNTH = preludeContext()["synth"] as Record<
  string,
  Record<string, unknown>
>;

const buildContext = (): Partial<AudioBuiltins> => {
  const context: Record<string, unknown> = {
    system: {},
    config: {},
    audio: {
      theme: {
        $type: "audio",
        $name: "theme",
        src: "theme.ogg",
        volume: 0.8,
        loop: true,
        loop_start: 1.5,
        loop_end: 12.0,
        cues: [0, 4, 8],
      },
      rain: {
        $type: "audio",
        $name: "rain",
        src: "rain.ogg",
        volume: 0.6,
        loop: true,
      },
      click: {
        $type: "audio",
        $name: "click",
        src: "click.ogg",
        volume: 1,
        loop: false,
      },
    },
    layered_audio: {
      storm: {
        $type: "layered_audio",
        $name: "storm",
        cues: [2, 6],
        assets: [
          { $type: "audio", $name: "rain" },
          { $type: "audio", $name: "theme" },
        ],
      },
    },
    synth: {
      ...PRELUDE_SYNTH,
      beep: {
        ...PRELUDE_SYNTH["character"],
        $type: "synth",
        $name: "beep",
      },
    },
    mixer: {
      bgm: { $type: "mixer", $name: "bgm", gain: 0.75 },
      sfx: { $type: "mixer", $name: "sfx", gain: 0.9 },
    },
    channel: {
      music: {
        $type: "channel",
        $name: "music",
        mixer: { $type: "mixer", $name: "bgm" },
        loop: true,
        play_behavior: "replace",
      },
      ambient: {
        $type: "channel",
        $name: "ambient",
        mixer: "bgm",
        loop: true,
        play_behavior: "stack",
      },
      sound: {
        $type: "channel",
        $name: "sound",
        mixer: "sfx",
        loop: false,
        play_behavior: "stack",
      },
    },
  };
  applyBuiltinDefaults(context);
  return context as unknown as Partial<AudioBuiltins>;
};

describe("AudioAssetCatalog pure lookups", () => {
  it("resolves audio, layered_audio cues, synths with ~-tone suffixes, and mixer names without RPC imports", async () => {
    const mod = await importCollaborator<CatalogModule>(
      "catalog/AudioAssetCatalog.ts",
    );

    const context = buildContext();
    const catalog = new mod.AudioAssetCatalog(() => context);

    expect(catalog.getMixerName("music")).toBe("bgm");
    expect(catalog.getMixerName("ambient")).toBe("bgm");
    expect(catalog.getMixerName("unconfigured")).toBe("unconfigured");
    expect(catalog.getMixerName("constructor")).toBe("constructor");
    expect(catalog.getMixerName("__proto__")).toBe("__proto__");
    expect(catalog.getMixerName(undefined)).toBe("");
    expect(catalog.getMixerGain("bgm")).toBe(0.75);
    expect(catalog.getMixerGain("missing")).toBe(1);
    expect(catalog.getMixerGain("constructor")).toBe(1);
    expect(catalog.getCues("audio.theme")).toEqual([0, 4, 8]);
    expect(catalog.getCues("layered_audio.storm")).toEqual([2, 6]);
    expect(catalog.getCues("audio.constructor")).toBeUndefined();
    expect(catalog.getCues("constructor.theme")).toBeUndefined();
    expect(catalog.getCues("invalid")).toBeUndefined();

    const layered = catalog.getAudioData("ambient", "storm");
    expect(layered).toHaveLength(2);
    expect(layered[0]?.key).toBe("audio.rain");
    expect(layered[0]?.syncedTo).toBe("layered_audio.storm");
    expect(layered[0]?.cues).toEqual([2, 6]);
    expect(layered[0]?.tones).toBeUndefined();
    expect(layered[1]?.key).toBe("audio.theme");
    expect(layered[1]?.syncedTo).toBe("audio.theme");
    expect(layered[1]?.cues).toEqual([0, 4, 8]);
    expect(layered[1]?.tones).toBeUndefined();

    const bareSynthItems = catalog.resolveLoadParams("sound", ["beep"]);
    expect(bareSynthItems).toHaveLength(1);
    expect(bareSynthItems[0]?.synth?.$name).toBe("beep");
    expect(bareSynthItems[0]?.tones).toEqual([{}]);

    const synthItems = catalog.resolveLoadParams("sound", ["synth.beep~C4~E4"]);
    expect(synthItems).toHaveLength(1);
    expect(synthItems[0]?.synth?.$name).toBe("beep");
    expect(synthItems[0]?.tones).toHaveLength(2);
    expect(mod.isSynth({ $type: "synth" }, "audio")).toBe(true);
    expect(mod.isSynth({ src: "a.ogg" }, "audio")).toBe(false);
  });
});

describe("AudioChannelPlanner pure state reducer and rollback", () => {
  it("plans replace, stack, queue, fade and rolls back failed carried plans cleanly", async () => {
    const catalogMod = await importCollaborator<CatalogModule>(
      "catalog/AudioAssetCatalog.ts",
    );
    const plannerMod = await importCollaborator<PlannerModule>(
      "plan/AudioChannelPlanner.ts",
    );

    const context = buildContext();
    const state: AudioState = {};
    const catalog = new catalogMod.AudioAssetCatalog(() => context);
    const planner = new plannerMod.AudioChannelPlanner({
      catalog,
      getContext: () => context,
      getState: () => state,
    });

    const first = planner.plan("music", [
      { control: "play", assets: ["theme"], to: 0.9 },
    ]);
    expect([...first.audioToLoad].map((d) => d.key)).toEqual(["audio.theme"]);
    expect(first.updates).toEqual([
      expect.objectContaining({
        control: "start",
        key: "audio.theme",
        loop: true,
        to: 0.9,
      }),
    ]);
    expect(state.channels?.["music"]?.looping).toEqual([
      { key: "audio.theme", syncedTo: "audio.theme", to: 0.9 },
    ]);

    planner.plan("ambient", [{ control: "play", assets: ["theme"], to: 0.8 }]);
    const stacked = planner.plan("ambient", [
      { control: "play", assets: ["rain"], to: 0.5 },
    ]);
    expect(stacked.updates.map((u) => u.control)).toEqual(["start"]);
    expect(state.channels?.["ambient"]?.looping).toEqual([
      { key: "audio.theme", syncedTo: "audio.theme", to: 0.8 },
      { key: "audio.rain", to: 0.5 },
    ]);
    const queued = planner.plan("ambient", [
      { control: "queue", assets: ["theme"], to: 0.7 },
    ]);
    expect(queued.updates.map((u) => u.control)).toEqual(["await", "start"]);
    expect(state.channels?.["ambient"]?.looping).toEqual([
      { key: "audio.theme", syncedTo: "audio.theme", to: 0.7 },
    ]);

    const snapshot = planner.channelPlanState("music");
    const carried = planner.plan("music", [
      { control: "play", assets: ["rain"], to: 0.4 },
    ]);
    expect(carried.updates.map((u) => u.control)).toEqual(["stop", "start"]);
    const own = planner.plan("music", [{ control: "fade", to: 0.2 }]);
    expect(own.updates).toEqual([
      expect.objectContaining({
        control: "fade",
        to: 0.2,
      }),
    ]);
    expect(state.channels?.["music"]?.looping).toEqual([
      { key: "audio.rain", to: 0.2 },
    ]);
    const mark = planner.channelPlanMark("music");
    expect(planner.channelPlanMarkIs("music", mark)).toBe(true);

    planner.restoreChannelPlanState("music", snapshot);
    const replanned = planner.plan(
      "music",
      [{ control: "fade", to: 0.2 }],
      (d) => d.key !== "audio.rain",
    );
    expect(replanned.updates).toEqual([
      expect.objectContaining({
        control: "fade",
        to: 0.2,
      }),
    ]);
    expect(state.channels?.["music"]?.looping).toEqual([
      { key: "audio.theme", syncedTo: "audio.theme", to: 0.2 },
    ]);

    planner.onReplay();
    planner.plan("music", [{ control: "stop" }]);
    expect(planner.channelsCurrentlyPlaying.get("music")?.size ?? 0).toBe(0);
    planner.onReplayEnd();
    expect(
      planner.channelsCurrentlyPlaying.get("music")?.has("audio.theme"),
    ).toBe(true);
  });
});

interface EmittedCall {
  msg: RequestMessage<string, Record<string, unknown>, unknown>;
  transfer?: ArrayBuffer[];
}

describe("AudioPlaybackTransport epoch, page and timeout gating", () => {
  it("transfers SynthBuffer samples once per held epoch, re-synthesizes after release, re-arms triggers across page reloads, and bounds restoreChannel by timeout", async () => {
    const catalogMod = await importCollaborator<CatalogModule>(
      "catalog/AudioAssetCatalog.ts",
    );
    const plannerMod = await importCollaborator<PlannerModule>(
      "plan/AudioChannelPlanner.ts",
    );
    const transportMod = await importCollaborator<TransportModule>(
      "transport/AudioPlaybackTransport.ts",
    );

    const context = buildContext();
    const state: AudioState = {};
    const catalog = new catalogMod.AudioAssetCatalog(() => context);
    const planner = new plannerMod.AudioChannelPlanner({
      catalog,
      getContext: () => context,
      getState: () => state,
    });

    let epoch = 1;
    let page = 1;
    let nextId = 0;
    const ready = new Map<number, (time?: number) => void>();
    const emitted: EmittedCall[] = [];
    const timers: (() => void)[] = [];
    let releaseSlowLoad: (() => void) | undefined;
    let checkpointRefreshes = 0;
    let customLoadAudio:
      | ((data: LoadAudioPlayerParams) => Promise<boolean>)
      | undefined;

    let transport!: AudioPlaybackTransport;
    const host: AudioTransportHost = {
      catalog,
      planner,
      isPreviewing: () => false,
      isPreviewAudio: () => true,
      isSimulating: () => false,
      getEpoch: () => epoch,
      getPage: () => page,
      superseded: (e) => epoch !== e,
      getBeatTimeoutSeconds: () => 0.05,
      setTimeout: (fn) => {
        timers.push(fn);
        return timers.length;
      },
      clearTimeout: () => {},
      emitSettled: async <M extends string, P, R>(
        msg: RequestMessage<M, P, R>,
        transfer?: ArrayBuffer[],
      ): Promise<R | undefined> => {
        const params = (msg.params ?? {}) as Record<string, unknown>;
        emitted.push({
          msg: msg as unknown as RequestMessage<
            string,
            Record<string, unknown>,
            unknown
          >,
          transfer,
        });
        if (msg.method === "audio/load" && params["key"] === "audio.rain") {
          await new Promise<void>((resolve) => {
            releaseSlowLoad = resolve;
          });
        }
        return {} as R;
      },
      update: (channel, updates, time) =>
        transport.sendUpdate(channel, updates, time),
      loadAudio: (data) =>
        customLoadAudio
          ? customLoadAudio(data)
          : transport.performLoadAudio(data),
      loadAllAudio: (dataArray) => transport.performLoadAllAudio(dataArray),
      updateCheckpointState: () => {
        checkpointRefreshes += 1;
      },
      nextTriggerId: () => ++nextId,
      enableTrigger: (id, cb) => {
        if (cb) ready.set(id, cb);
      },
      deleteTriggerReady: (id) => {
        ready.delete(id);
      },
      isBaseTriggerReady: (id) => ready.has(id),
      fireBaseTrigger: (id, time) => {
        const cb = ready.get(id);
        ready.delete(id);
        cb?.(time);
      },
      trigger: (id, time) => transport.trigger(id, time),
    };
    transport = new transportMod.AudioPlaybackTransport(host);

    transport.onReceiveNotification(
      AudioSampleRateMessage.type.notification({
        sampleRate: 22050,
      }) as NotificationMessage,
    );
    transport.onReceiveNotification(
      AudioClockMessage.type.notification({
        time: 100,
        contextTime: 1,
        outputLatency: 0.025,
      }) as NotificationMessage,
    );
    expect(transport.outputLatency).toBe(0.025);

    const synthInstruction: AudioInstruction = {
      control: "start",
      assets: ["synth.beep~C4"],
    };
    const synthId = transport.schedule("sound", [synthInstruction]);
    await new Promise((r) => setTimeout(r, 0));
    expect(transport.isReady(synthId)).toBe(true);
    const loadCalls = () =>
      emitted.filter(({ msg }) => msg.method === "audio/load");
    expect(loadCalls()).toHaveLength(1);
    expect(loadCalls()[0]?.msg.params?.["samples"]).toBeInstanceOf(
      Float32Array,
    );
    expect(loadCalls()[0]?.transfer).toHaveLength(1);

    page = 2;
    expect(transport.isReady(synthId)).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(transport.isReady(synthId)).toBe(true);
    expect(loadCalls()).toHaveLength(2);
    expect(loadCalls()[1]?.msg.params?.["held"]).toBe(true);

    transport.trigger(synthId, 50);
    expect(
      emitted.some(
        ({ msg }) =>
          msg.method === "audio/update" && msg.params?.["time"] === 50,
      ),
    ).toBe(true);

    transport.onReceiveNotification(
      AudioReleasedMessage.type.notification({
        channel: "sound",
        key: "synth.beep~C4",
      }) as NotificationMessage,
    );
    const releasedReloadId = transport.schedule("sound", [synthInstruction]);
    await new Promise((r) => setTimeout(r, 0));
    expect(transport.isReady(releasedReloadId)).toBe(true);
    expect(loadCalls()).toHaveLength(3);
    expect(loadCalls()[2]?.msg.params?.["held"]).toBeUndefined();
    expect(loadCalls()[2]?.msg.params?.["samples"]).toBeInstanceOf(
      Float32Array,
    );
    expect(loadCalls()[2]?.transfer).toHaveLength(1);

    state.channels = {
      ambient: {
        looping: [
          { key: "audio.theme", to: 1 },
          { key: "audio.rain", to: 0.5 },
        ],
      },
    };
    timers.length = 0;
    const restorePromise = transport.onRestore(context.mixer);
    await new Promise((r) => setTimeout(r, 0));
    expect(timers).toHaveLength(1);
    timers[0]?.();
    await restorePromise;

    const startedKeys = () =>
      emitted
        .filter(({ msg }) => msg.method === "audio/update")
        .flatMap(({ msg }) => {
          const updates = (msg.params?.["updates"] ??
            []) as AudioPlayerUpdate[];
          return updates
            .filter((u) => u.control === "start")
            .map((u) => u.key);
        });
    expect(startedKeys()).toContain("audio.theme");
    expect(startedKeys()).not.toContain("audio.rain");

    releaseSlowLoad?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(startedKeys()).toContain("audio.rain");

    customLoadAudio = async (data: LoadAudioPlayerParams) =>
      data.key !== "audio.rain";
    planner.plan("music", [{ control: "play", assets: ["theme"], to: 1 }]);
    const carriedId = transport.scheduleWithCarried(
      "music",
      [{ control: "play", assets: ["rain"], to: 0.5 }],
      [{ control: "fade", to: 0.3 }],
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(transport.carriedLoadsSettled(carriedId)).toBe(true);
    expect(transport.carriedLoadFailed(carriedId)).toBe(true);
    transport.endCarriedWait([carriedId]);
    transport.triggerAll([carriedId], 200);
    expect(checkpointRefreshes).toBe(1);
    expect(state.channels?.["music"]?.looping).toEqual([
      { key: "audio.theme", syncedTo: "audio.theme", to: 0.3 },
    ]);

    transport.sendUpdate("music", [
      { control: "start", key: "audio.theme", loop: true, to: 0.3 },
    ]);
    const pendingTurnId = transport.schedule("music", [
      { control: "fade", to: 0.6 },
    ]);
    transport.awaitStart([pendingTurnId]);
    expect(
      planner.loopsHeld(transport.awaitingStart).get("music")?.get("audio.theme"),
    ).toBe(0.3);
    transport.endTurn([pendingTurnId]);
    expect(transport.loopsPlaying().get("music")?.get("audio.theme")).toEqual({
      looping: true,
      to: 0.6,
    });

    const beforeLoops = transport.loopsPlaying();
    delete state.channels?.["ambient"];
    const settled = transport.settleLoops(beforeLoops);
    expect(settled.stoppedLoops).toEqual(
      expect.arrayContaining([
        { channel: "ambient", key: "audio.theme" },
        { channel: "ambient", key: "audio.rain" },
      ]),
    );
    expect(settled.loops).toContainEqual({
      channel: "music",
      key: "audio.theme",
      play: "continue",
    });

    planner.setCurrentlyPlaying(
      "typewriter",
      { control: "start", key: "synth.beep~C4" },
      { channel: "typewriter", key: "synth.beep~C4", volume: 1 },
    );
    const updatesBeforePreviewSettle = emitted.length;
    transport.settlePreview();
    expect(
      emitted
        .slice(updatesBeforePreviewSettle)
        .some(
          ({ msg }) =>
            msg.method === "audio/update" &&
            msg.params?.["channel"] === "typewriter",
        ),
    ).toBe(true);

    transport.silence();
    expect(transport.loopsPlaying().size).toBe(0);
  });
});
