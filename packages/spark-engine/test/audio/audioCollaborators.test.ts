import { applyBuiltinDefaults } from "@impower/sparkdown/src/compiler/utils/applyBuiltinDefaults";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { AudioInstruction } from "../../src/game/core/types/Instruction";
import { AudioClockMessage } from "../../src/game/modules/audio/classes/messages/AudioClockMessage";
import { AudioReleasedMessage } from "../../src/game/modules/audio/classes/messages/AudioReleasedMessage";
import { AudioSampleRateMessage } from "../../src/game/modules/audio/classes/messages/AudioSampleRateMessage";
import type { AudioBuiltins } from "../../src/game/modules/audio/types/AudioBuiltins";
import type { AudioPlayerUpdate } from "../../src/game/modules/audio/types/AudioPlayerUpdate";
import type { LoadAudioPlayerParams } from "../../src/game/modules/audio/types/LoadAudioPlayerParams";
import { preludeContext } from "../harness/compilePrelude";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const AUDIO_SRC = path.resolve(TEST_DIR, "../../src/game/modules/audio");

const importCollaborator = async <T>(relFromAudio: string): Promise<T> => {
  const fullPath = path.join(AUDIO_SRC, relFromAudio);
  expect(fs.existsSync(fullPath)).toBe(true);
  const spec = `../../src/game/modules/audio/${relFromAudio.replace(/\.ts$/, "")}`;
  return (await import(spec)) as T;
};

const PRELUDE_SYNTH = preludeContext()["synth"] as Record<string, any>;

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
    const mod = await importCollaborator<{
      AudioAssetCatalog: new (
        getContext: () => Partial<AudioBuiltins> | undefined,
      ) => {
        getMixerName(channel: string | undefined): string;
        getMixerGain(mixer: string): number;
        getCues(syncedTo: string): number[] | undefined;
        getAudioData(channel: string, key: string): LoadAudioPlayerParams[];
        resolveLoadParams(
          channel: string,
          names: string[],
        ): LoadAudioPlayerParams[];
      };
      isSynth: (asset: object, type: string) => boolean;
    }>("catalog/AudioAssetCatalog.ts");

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
    expect(layered[1]?.key).toBe("audio.theme");
    expect(layered[1]?.syncedTo).toBe("audio.theme");
    expect(layered[1]?.cues).toEqual([0, 4, 8]);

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
    const catalogMod = await importCollaborator<{
      AudioAssetCatalog: new (
        getContext: () => Partial<AudioBuiltins> | undefined,
      ) => any;
    }>("catalog/AudioAssetCatalog.ts");
    const plannerMod = await importCollaborator<{
      AudioChannelPlanner: new (options: {
        catalog: any;
        getContext: () => Partial<AudioBuiltins> | undefined;
        getState?: () => { channels?: Record<string, any> };
      }) => any;
    }>("plan/AudioChannelPlanner.ts");

    const context = buildContext();
    const state: { channels?: Record<string, any> } = {};
    const catalog = new catalogMod.AudioAssetCatalog(() => context);
    const planner = new plannerMod.AudioChannelPlanner({
      catalog,
      getContext: () => context,
      getState: () => state,
    });

    const first = planner.plan("music", [
      { control: "play", assets: ["theme"], to: 0.9 } as AudioInstruction,
    ]);
    expect([...first.audioToLoad].map((d: LoadAudioPlayerParams) => d.key)).toEqual([
      "audio.theme",
    ]);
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

    const snapshot = planner.channelPlanState("music");
    const carried = planner.plan("music", [
      { control: "play", assets: ["rain"], to: 0.4 } as AudioInstruction,
    ]);
    expect(carried.updates.map((u: AudioPlayerUpdate) => u.control)).toEqual([
      "stop",
      "start",
    ]);
    const own = planner.plan("music", [
      { control: "fade", to: 0.2 } as AudioInstruction,
    ]);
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
      [{ control: "fade", to: 0.2 } as AudioInstruction],
      (d: LoadAudioPlayerParams) => d.key !== "audio.rain",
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
    planner.plan("music", [{ control: "stop" } as AudioInstruction]);
    expect(planner.channelsCurrentlyPlaying.get("music")?.size ?? 0).toBe(0);
    planner.onReplayEnd();
    expect(
      planner.channelsCurrentlyPlaying.get("music")?.has("audio.theme"),
    ).toBe(true);
  });
});

describe("AudioPlaybackTransport epoch, page and timeout gating", () => {
  it("transfers SynthBuffer samples once per held epoch, re-arms triggers across page reloads, and bounds restoreChannel by timeout", async () => {
    const catalogMod = await importCollaborator<{
      AudioAssetCatalog: new (
        getContext: () => Partial<AudioBuiltins> | undefined,
      ) => any;
    }>("catalog/AudioAssetCatalog.ts");
    const plannerMod = await importCollaborator<{
      AudioChannelPlanner: new (options: {
        catalog: any;
        getContext: () => Partial<AudioBuiltins> | undefined;
        getState?: () => { channels?: Record<string, any> };
      }) => any;
    }>("plan/AudioChannelPlanner.ts");
    const transportMod = await importCollaborator<{
      AudioPlaybackTransport: new (host: any) => any;
    }>("transport/AudioPlaybackTransport.ts");

    const context = buildContext();
    const state: { channels?: Record<string, any> } = {};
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
    const emitted: { msg: any; transfer?: ArrayBuffer[] }[] = [];
    const timers: (() => void)[] = [];
    let releaseSlowLoad: (() => void) | undefined;

    let transport: any;
    const host = {
      catalog,
      planner,
      isPreviewing: () => false,
      isPreviewAudio: () => true,
      isSimulating: () => false,
      getEpoch: () => epoch,
      getPage: () => page,
      superseded: (e: number) => epoch !== e,
      getRestoreTimeoutSeconds: () => 0.05,
      setTimeout: (fn: () => void) => {
        timers.push(fn);
        return timers.length;
      },
      emitSettled: async (msg: any, transfer?: ArrayBuffer[]) => {
        emitted.push({ msg, transfer });
        if (msg.method === "audio/load" && msg.params.key === "audio.rain") {
          await new Promise<void>((resolve) => {
            releaseSlowLoad = resolve;
          });
        }
        return {};
      },
      update: (channel: string, updates: AudioPlayerUpdate[], time?: number) =>
        transport.sendUpdate(channel, updates, time),
      loadAudio: (data: LoadAudioPlayerParams) =>
        transport.performLoadAudio(data),
      loadAllAudio: (dataArray: LoadAudioPlayerParams[]) =>
        transport.performLoadAllAudio(dataArray),
      updateCheckpointState: () => {},
      nextTriggerId: () => ++nextId,
      enableTrigger: (id: number, cb?: (time?: number) => void) => {
        if (cb) ready.set(id, cb);
      },
      deleteTriggerReady: (id: number) => {
        ready.delete(id);
      },
      isBaseTriggerReady: (id: number) => ready.has(id),
      fireBaseTrigger: (id: number, time?: number) => {
        const cb = ready.get(id);
        ready.delete(id);
        cb?.(time);
      },
      trigger: (id: number, time?: number) => transport.trigger(id, time),
    };
    transport = new transportMod.AudioPlaybackTransport(host);

    transport.onReceiveNotification(
      AudioSampleRateMessage.type.notification({ sampleRate: 22050 }),
    );
    transport.onReceiveNotification(
      AudioClockMessage.type.notification({
        time: 100,
        contextTime: 1,
        outputLatency: 0.025,
      }),
    );
    expect(transport.outputLatency).toBe(0.025);

    const synthId = transport.schedule("sound", [
      { control: "start", assets: ["synth.beep~C4"] } as AudioInstruction,
    ]);
    await new Promise((r) => setTimeout(r, 0));
    expect(transport.isReady(synthId)).toBe(true);
    const loadCalls = () =>
      emitted.filter(({ msg }) => msg.method === "audio/load");
    expect(loadCalls()).toHaveLength(1);
    expect(loadCalls()[0]?.msg.params.samples).toBeInstanceOf(Float32Array);
    expect(loadCalls()[0]?.transfer).toHaveLength(1);

    page = 2;
    expect(transport.isReady(synthId)).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(transport.isReady(synthId)).toBe(true);
    expect(loadCalls()).toHaveLength(2);
    expect(loadCalls()[1]?.msg.params.held).toBe(true);

    transport.onReceiveNotification(
      AudioReleasedMessage.type.notification({
        channel: "sound",
        key: "synth.beep~C4",
      }),
    );
    transport.trigger(synthId, 50);
    expect(
      emitted.some(
        ({ msg }) => msg.method === "audio/update" && msg.params.time === 50,
      ),
    ).toBe(true);

    state.channels = {
      ambient: {
        looping: [
          { key: "audio.theme", to: 1 },
          { key: "audio.rain", to: 0.5 },
        ],
      },
    };
    const restorePromise = transport.onRestore(context.mixer);
    await new Promise((r) => setTimeout(r, 0));
    expect(timers).toHaveLength(1);
    timers[0]?.();
    await restorePromise;

    const startedKeys = () =>
      emitted
        .filter(({ msg }) => msg.method === "audio/update")
        .flatMap(({ msg }) =>
          msg.params.updates
            .filter((u: AudioPlayerUpdate) => u.control === "start")
            .map((u: AudioPlayerUpdate) => u.key),
        );
    expect(startedKeys()).toContain("audio.theme");
    expect(startedKeys()).not.toContain("audio.rain");

    releaseSlowLoad?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(startedKeys()).toContain("audio.rain");

    let checkpointRefreshes = 0;
    host.updateCheckpointState = () => {
      checkpointRefreshes += 1;
    };
    host.loadAudio = async (data: LoadAudioPlayerParams) =>
      data.key !== "audio.rain";
    planner.plan("music", [
      { control: "play", assets: ["theme"], to: 1 } as AudioInstruction,
    ]);
    const carriedId = transport.scheduleWithCarried(
      "music",
      [{ control: "play", assets: ["rain"], to: 0.5 } as AudioInstruction],
      [{ control: "fade", to: 0.3 } as AudioInstruction],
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
  });
});
