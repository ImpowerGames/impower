import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import { getContextEntry } from "@impower/sparkdown/src/compiler/utils/getContextEntry";
import { Module } from "../../../core/classes/Module";
import { ownEntry, setOwnEntry } from "../../../core/utils/ownEntry";
import type { AudioInstruction } from "../../../core/types/Instruction";
import type {
  SettledLoop,
  StoppedLoop,
} from "../../../core/types/RunHistory";
import type { AudioBuiltins } from "../types/AudioBuiltins";
import type { AudioPlayerUpdate } from "../types/AudioPlayerUpdate";
import type { ChannelState } from "../types/ChannelState";
import type { LoadAudioPlayerParams } from "../types/LoadAudioPlayerParams";
import type { Synth } from "../types/Synth";
import { parseTones } from "../utils/parseTones";
import { SynthBuffer } from "./helpers/SynthBuffer";
import { AudioClockMessage } from "./messages/AudioClockMessage";
import { AudioReleasedMessage } from "./messages/AudioReleasedMessage";
import { AudioSampleRateMessage } from "./messages/AudioSampleRateMessage";
import { ConfigureAudioMixerMessage } from "./messages/ConfigureAudioMixerMessage";
import {
  LoadAudioPlayerMessage,
  type LoadAudioPlayerMessageMap,
} from "./messages/LoadAudioPlayerMessage";
import {
  UpdateAudioPlayersMessage,
  type UpdateAudioPlayersMessageMap,
} from "./messages/UpdateAudioPlayersMessage";

const isSynth = (asset: object, type: string): boolean =>
  ("$type" in asset && asset.$type === "synth") ||
  type === "synth" ||
  "shape" in asset;

export interface AudioConfig {}

const BEAT_SCOPED_CHANNELS = new Set(["sound", "voice"]);

export interface AudibleLoop {
  to: number | undefined;
  looping: boolean;
}

interface TriggerLoad {
  audio: LoadAudioPlayerParams[];
  reloadAlso?: () => void;
  fire: (time?: number) => void;
  page: number;
}

export interface AudioState {
  channels?: Record<string, ChannelState>;
}

interface ChannelPlanMark {
  playingMap: Map<string, Map<string, LoadAudioPlayerParams>>;
  state: AudioState;
  plans: number;
}

interface ChannelPlanState {
  playing: Map<string, LoadAudioPlayerParams> | undefined;
  saved: ChannelState | undefined;
}

interface PlannedFrom {
  channel: string;
  saved: ChannelState | undefined;
}

export type AudioMessageMap = LoadAudioPlayerMessageMap &
  UpdateAudioPlayersMessageMap;

export class AudioModule extends Module<
  AudioState,
  AudioMessageMap,
  AudioBuiltins
> {
  protected _channelsCurrentlyPlaying: Map<
    string,
    Map<string, LoadAudioPlayerParams>
  > = new Map();

  protected _outputLatency = 0;
  get outputLatency() {
    return this._outputLatency;
  }

  protected _pageHears = false;

  protected _sampleRate?: number;

  protected _pageHolds = new Map<string, number>();

  protected _triggerLoads = new Map<number, TriggerLoad>();

  override onReceiveNotification(msg: NotificationMessage): void {
    if (AudioClockMessage.type.isNotification(msg)) {
      this._outputLatency = msg.params.outputLatency;
      const hears = msg.params.contextTime != null;
      if (hears && !this._pageHears && this.context.system.previewing) {
        this.forgetHeard();
      }
      this._pageHears = hears;
    }
    if (AudioSampleRateMessage.type.isNotification(msg)) {
      this._sampleRate = msg.params.sampleRate;
    }
    if (AudioReleasedMessage.type.isNotification(msg)) {
      this._pageHolds.delete(`${msg.params.channel}/${msg.params.key}`);
    }
  }

  forgetHeard(): void {
    this._audible = new Map();
    this._sounding = new Map();
    this._loopStartEpochs = new Map();
  }

  silence(): void {
    const channels = new Set([
      ...this._audible.keys(),
      ...this._sounding.keys(),
      ...this._channelsCurrentlyPlaying.keys(),
    ]);
    for (const channel of channels) {
      this.update(channel, [{ control: "stop", now: true }]);
    }
    this.forgetHeard();
  }

  settlePreview(): void {
    if (!this._game.previewAudio) {
      return;
    }
    if (this._channelsCurrentlyPlaying.get("typewriter")?.size) {
      this.update("typewriter", [{ control: "stop", now: true }]);
    }
    this.settleLoops(this.loopsPlaying());
  }

  recordBeat(audio: Record<string, AudioInstruction[]> | undefined): void {
    this._channelsCurrentlyPlaying = this.playingFromState();
    for (const [channel, sequence] of Object.entries(audio ?? {})) {
      this.plan(channel, sequence);
    }
    this._channelsCurrentlyPlaying = this.playingFromState();
  }

  override getStored() {
    return [];
  }

  protected _audible = new Map<string, Map<string, AudibleLoop>>();

  protected _sounding = new Map<string, Set<string>>();

  protected _loopStartEpochs = new Map<string, number>();

  protected _plans = new Map<string, number>();

  protected _carriedLoads = new Map<
    number,
    { settled: () => boolean; failed: () => boolean; freeze: () => Set<string> }
  >();

  protected _plannedFrom = new Map<number, PlannedFrom>();

  protected _awaitingStart = new Map<string, ChannelState | undefined>();

  protected _awaitingTriggers = new Set<number>();

  override onReset() {
    this._channelsCurrentlyPlaying = new Map();
    this._audible = new Map();
    this._sounding = new Map();
    this._loopStartEpochs = new Map();
    this._carriedLoads = new Map();
    this.forgetAwaitedStarts();
  }

  protected forgetAwaitedStarts(): void {
    this._plannedFrom = new Map();
    this._awaitingStart = new Map();
    this._awaitingTriggers = new Set();
  }

  protected notePlannedFrom(
    triggerId: number,
    channel: string,
    saved: ChannelState | undefined,
  ): void {
    if (!this.context.system.simulating) {
      this._plannedFrom.set(triggerId, { channel, saved });
    }
  }

  awaitStart(triggerIds: number[]): void {
    const ended = [...this._awaitingStart.keys()];
    this._awaitingStart = new Map();
    this._awaitingTriggers = new Set(triggerIds);
    for (const id of triggerIds) {
      const planned = this._plannedFrom.get(id);
      if (planned && !this._awaitingStart.has(planned.channel)) {
        this._awaitingStart.set(planned.channel, planned.saved);
      }
    }
    this._plannedFrom = new Map();
    this.settleChannels(ended);
  }

  endTurn(triggerIds: number[]): void {
    if (!triggerIds.some((id) => this._awaitingTriggers.has(id))) {
      return;
    }
    const ended = [...this._awaitingStart.keys()];
    this._awaitingStart = new Map();
    this._awaitingTriggers = new Set();
    this.settleChannels(ended);
  }

  protected muted(): boolean {
    return Boolean(this.context.system.previewing) && !this._game.previewAudio;
  }

  protected heldFade(
    key: string,
    loop: AudibleLoop | undefined,
    keys: ReadonlyMap<string, number | undefined>,
  ): AudioPlayerUpdate | undefined {
    if (!loop?.looping || !keys.has(key)) {
      return undefined;
    }
    const to = keys.get(key) ?? 1;
    return to !== (loop.to ?? 1)
      ? { control: "fade", key, to, now: true }
      : undefined;
  }

  protected settleChannels(channels: string[]): void {
    if (
      channels.length === 0 ||
      this.context.system.simulating ||
      this.muted()
    ) {
      return;
    }
    const held = this.loopsHeld();
    for (const channel of channels) {
      const keys = held.get(channel) ?? new Map<string, number | undefined>();
      const audible = this._audible.get(channel);
      const replaced: string[] = [];
      const fades: AudioPlayerUpdate[] = [];
      for (const [key, loop] of audible ?? []) {
        if (loop.looping && !keys.has(key)) {
          replaced.push(key);
        }
        const fade = this.heldFade(key, loop, keys);
        if (fade) {
          fades.push(fade);
        }
      }
      if (fades.length > 0) {
        this.update(channel, fades);
      }
      const silent = new Set(
        [...keys.keys()].filter((key) => !audible?.get(key)?.looping),
      );
      if (silent.size > 0) {
        void this.restoreChannel(channel, silent, replaced);
      } else if (replaced.length > 0) {
        this.update(
          channel,
          replaced.map((key) => ({ control: "stop", key, now: true })),
        );
      }
    }
  }

  protected savedChannelCopy(channel: string): ChannelState | undefined {
    const saved = ownEntry(this._state.channels, channel);
    return saved ? JSON.parse(JSON.stringify(saved)) : undefined;
  }

  protected savedLoops(channel: string): ChannelState["looping"] {
    if (this._awaitingStart.has(channel)) {
      return this._awaitingStart.get(channel)?.looping;
    }
    return ownEntry(this._state.channels, channel)?.looping;
  }

  protected savedChannels(): string[] {
    return Array.from(
      new Set([
        ...Object.keys(this._state.channels ?? {}),
        ...this._awaitingStart.keys(),
      ]),
    );
  }

  protected _pagePlaying?: Map<string, Map<string, LoadAudioPlayerParams>>;

  protected playingFromState(): Map<
    string,
    Map<string, LoadAudioPlayerParams>
  > {
    const playing = new Map<string, Map<string, LoadAudioPlayerParams>>();
    for (const [channel, channelState] of Object.entries(
      this._state.channels ?? {},
    )) {
      for (const { key } of channelState?.looping ?? []) {
        if (!key) {
          continue;
        }
        for (const d of this.getAudioData(channel, key)) {
          if (d.key) {
            const onChannel = playing.get(channel) ?? new Map();
            playing.set(channel, onChannel);
            onChannel.set(d.key, d);
          }
        }
      }
    }
    return playing;
  }

  override onReplay() {
    this._pagePlaying = this._channelsCurrentlyPlaying;
    this._channelsCurrentlyPlaying = this.playingFromState();
  }

  override async onLoad() {
    this.forgetAwaitedStarts();
    if (this._game.replaying) {
      this._channelsCurrentlyPlaying = this.playingFromState();
    }
  }

  override onReplayEnd() {
    this._channelsCurrentlyPlaying = this._pagePlaying ?? new Map();
    this._pagePlaying = undefined;
  }

  override async onConnected() {
    if (!this.context.system.previewing) {
      this._audible = new Map();
      this._loopStartEpochs = new Map();
    }
  }

  override async onRestore() {
    if (this.context.mixer) {
      for (const [k, v] of Object.entries(this.context.mixer)) {
        this.configure(k, v.gain);
      }
    }
    if (!this.context.system.previewing) {
      await Promise.all(
        this.savedChannels().map((channel) => this.restoreChannel(channel)),
      );
    }
  }

  loopsHeld(): Map<string, Map<string, number | undefined>> {
    const held = new Map<string, Map<string, number | undefined>>();
    for (const channel of this.savedChannels()) {
      const keys = new Map<string, number | undefined>();
      for (const { key, to } of this.savedLoops(channel) ?? []) {
        if (key) {
          keys.set(key, to);
        }
      }
      held.set(channel, keys);
    }
    return held;
  }

  loopsPlaying(): Map<string, Map<string, AudibleLoop>> {
    return new Map(
      [...this._audible].map(([channel, keys]) => [
        channel,
        new Map([...keys].map(([key, loop]) => [key, { ...loop }])),
      ]),
    );
  }

  settleLoops(
    before: ReadonlyMap<string, ReadonlyMap<string, AudibleLoop>>,
  ): { loops: SettledLoop[]; stoppedLoops: StoppedLoop[] } {
    const held = this.loopsHeld();
    for (const [channel, keys] of this._sounding) {
      const stops: AudioPlayerUpdate[] = [];
      for (const key of keys) {
        if (!held.get(channel)?.has(key) && !before.get(channel)?.has(key)) {
          stops.push({ control: "stop", key, now: true });
        }
      }
      if (stops.length > 0) {
        this.update(channel, stops);
      }
    }
    this._channelsCurrentlyPlaying = this.playingFromState();
    const loops: SettledLoop[] = [];
    const stoppedLoops: StoppedLoop[] = [];
    for (const [channel, keys] of before) {
      const stops: AudioPlayerUpdate[] = [];
      for (const key of keys.keys()) {
        if (!held.get(channel)?.has(key)) {
          stoppedLoops.push({ channel, key });
          stops.push({ control: "stop", key, now: true });
        }
      }
      if (stops.length > 0) {
        this.update(channel, stops);
      }
    }
    for (const [channel, keys] of held) {
      const was = before.get(channel);
      const starts = new Set<string>();
      const fades: AudioPlayerUpdate[] = [];
      for (const key of keys.keys()) {
        const audible = was?.get(key);
        if (audible?.looping) {
          loops.push({ channel, key, play: "continue" });
          const fade = this.heldFade(key, audible, keys);
          if (fade) {
            fades.push(fade);
          }
        } else if (audible) {
          loops.push({ channel, key, play: "continue" });
          starts.add(key);
        } else {
          loops.push({ channel, key, play: "start" });
          starts.add(key);
        }
      }
      if (fades.length > 0) {
        this.update(channel, fades);
      }
      if (starts.size > 0) {
        void this.restoreChannel(channel, starts);
      }
    }
    return { loops, stoppedLoops };
  }

  restartPending(): void {
    this.startSilentLoops(this.savedChannels());
  }

  protected startSilentLoops(channels: string[]): void {
    const held = this.loopsHeld();
    for (const channel of channels) {
      const keys = held.get(channel) ?? new Map<string, number | undefined>();
      const audible = this._audible.get(channel);
      const silent = new Set(
        [...keys.keys()].filter((key) => !audible?.get(key)?.looping),
      );
      if (silent.size > 0) {
        void this.restoreChannel(channel, silent);
      }
    }
  }

  protected async restoreChannel(
    channel: string,
    only?: ReadonlySet<string>,
    replaced: readonly string[] = [],
  ) {
    const epoch = this._game.connection.epoch;
    const restored: {
      update: AudioPlayerUpdate;
      data: LoadAudioPlayerParams[];
    }[] = [];
    const awaiting = this._awaitingStart.has(channel);
    const looping = this.savedLoops(channel);
    if (looping) {
      for (const state of looping) {
        if (only && !(state.key && only.has(state.key))) {
          continue;
        }
        const update: AudioPlayerUpdate = {
          control: "start",
          key: state.key,
          to: state.to ?? 1,
          loop: true,
          now: true,
        };
        const dataArray = state.key ? this.getAudioData(channel, state.key) : [];
        for (const d of dataArray) {
          if (state.syncedTo) {
            const cues = this.getCues(state.syncedTo);
            if (cues) {
              d.cues = cues;
            }
          }
          if (!awaiting) {
            this.setCurrentlyPlaying(channel, update, d);
          }
        }
        restored.push({ update, data: dataArray });
      }
    }
    const loading = restored.map((entry) => {
      const load = {
        ...entry,
        loaded: false,
        failed: false,
        promise: Promise.resolve(),
      };
      load.promise = this.loadAllAudio(entry.data).then((answered) => {
        load.loaded = true;
        load.failed = answered === false;
      });
      return load;
    });
    const all = Promise.all(loading.map(({ promise }) => promise));
    const timeoutSeconds = this._game.module?.assets?.config.restore_timeout ?? 0;
    if (timeoutSeconds > 0) {
      await Promise.race([
        all,
        new Promise<void>((resolve) =>
          this.context.system.setTimeout(resolve, timeoutSeconds * 1000),
        ),
      ]);
    } else {
      await all;
    }
    if (this.superseded(epoch) || this.muted()) {
      return;
    }
    let stopsSent = false;
    const withStops = (starts: AudioPlayerUpdate[]): AudioPlayerUpdate[] => {
      if (stopsSent || starts.length === 0) {
        return starts;
      }
      stopsSent = true;
      const held = this.loopsHeld().get(channel);
      const audible = this._audible.get(channel);
      const stops: AudioPlayerUpdate[] = replaced
        .filter((key) => !held?.has(key) && audible?.get(key)?.looping)
        .map((key) => ({ control: "stop", key, now: true }));
      return [...stops, ...starts];
    };
    const startable = ({
      update,
      data,
      failed,
    }: (typeof loading)[number]): AudioPlayerUpdate | undefined => {
      if (failed) {
        return undefined;
      }
      const playing = this._channelsCurrentlyPlaying.get(channel);
      if (
        !this._awaitingStart.has(channel) &&
        data.length > 0 &&
        !data.some((d) => d.key && playing?.has(d.key))
      ) {
        return undefined;
      }
      if (!update.key) {
        return update;
      }
      if (
        this._audible.get(channel)?.get(update.key)?.looping &&
        this._loopStartEpochs.get(`${channel}/${update.key}`) === epoch
      ) {
        return undefined;
      }
      const held = this.loopsHeld().get(channel);
      if (!held?.has(update.key)) {
        return undefined;
      }
      return { ...update, to: held.get(update.key) ?? 1 };
    };
    this.update(
      channel,
      withStops(
        loading
          .filter(({ loaded }) => loaded)
          .map(startable)
          .filter((update): update is AudioPlayerUpdate => update != null),
      ),
    );
    for (const late of loading.filter(({ loaded }) => !loaded)) {
      void late.promise.then(() => {
        if (this.superseded(epoch) || this.muted()) {
          return;
        }
        const update = startable(late);
        if (update) {
          this.update(channel, withStops([update]));
        }
      });
    }
  }

  protected noteSounding(channel: string, updates: AudioPlayerUpdate[]): void {
    if (!BEAT_SCOPED_CHANNELS.has(channel)) {
      return;
    }
    let sounding = this._sounding.get(channel);
    for (const update of updates) {
      if (update.control === "stop") {
        if (update.key) {
          sounding?.delete(update.key);
        } else {
          sounding?.clear();
        }
      } else if (update.control === "start" && update.key) {
        if (!sounding) {
          sounding = new Set();
          this._sounding.set(channel, sounding);
        }
        sounding.add(update.key);
      }
    }
  }

  protected hear(channel: string, updates: AudioPlayerUpdate[]): void {
    this.noteSounding(channel, updates);
    let audible = this._audible.get(channel);
    for (const update of updates) {
      if (update.control === "stop") {
        for (const key of update.key ? [update.key] : [...(audible?.keys() ?? [])]) {
          this._loopStartEpochs.delete(`${channel}/${key}`);
        }
        if (update.key) {
          audible?.delete(update.key);
        } else {
          audible?.clear();
        }
      } else if (update.control === "start" && update.key) {
        if (update.loop) {
          if (!audible) {
            audible = new Map();
            this._audible.set(channel, audible);
          }
          audible.set(update.key, { to: update.to, looping: true });
          this._loopStartEpochs.set(
            `${channel}/${update.key}`,
            this._game.connection.epoch,
          );
        } else if (update.loop === false) {
          const loop = audible?.get(update.key);
          if (loop) {
            loop.looping = false;
          }
        }
      } else if (update.control === "fade") {
        for (const key of update.key ? [update.key] : [...(audible?.keys() ?? [])]) {
          const loop = audible?.get(key);
          if (loop) {
            loop.to = update.to;
          }
        }
      } else if (update.control === "await") {
        for (const loop of audible?.values() ?? []) {
          loop.looping = false;
        }
      }
    }
  }

  protected update(
    channel: string,
    updates: AudioPlayerUpdate[],
    time?: number,
  ) {
    this.hear(channel, updates);
    this.emitSettled(
      UpdateAudioPlayersMessage.type.request({
        channel,
        updates,
        ...(time != null ? { time } : {}),
      }),
    );
  }

  protected getMixerName(channel: string | undefined): string {
    const mixer = channel ? this.context?.channel?.[channel]?.mixer : undefined;
    const mixerName = (typeof mixer === "string" ? mixer : mixer?.$name) || "";
    return mixerName || channel || "";
  }

  protected _loadOutcomes = new WeakMap<
    LoadAudioPlayerParams,
    "loaded" | "empty" | "rejected"
  >();

  protected async loadAudio(data: LoadAudioPlayerParams): Promise<boolean> {
    const outcome = await this.requestLoad(data);
    this._loadOutcomes.set(data, outcome);
    return outcome === "loaded";
  }

  protected async requestLoad(
    data: LoadAudioPlayerParams,
  ): Promise<"loaded" | "empty" | "rejected"> {
    const mixer = this.getMixerName(data.channel);
    const mixerGain = this.context?.mixer?.[mixer]?.gain ?? 1;
    const sampleRate = this._sampleRate;
    const held = `${data.channel}/${data.key}`;
    const epoch = this._game.connection.epoch;
    const outcome = (answer: unknown) =>
      answer === undefined ? "rejected" : answer === null ? "empty" : "loaded";
    if (data.synth && data.tones && sampleRate) {
      if (this._pageHolds.get(held) === epoch) {
        const answer = await this.emitSettled(
          LoadAudioPlayerMessage.type.request({
            ...data,
            mixer,
            mixerGain,
            held: true,
          }),
        );
        if (!answer) {
          return outcome(answer);
        }
        if (!answer.needsSamples) {
          return "loaded";
        }
        if (this._game.connection.epoch !== epoch) {
          return "empty";
        }
        this._pageHolds.delete(held);
      }
      const samples = new SynthBuffer(data.synth, data.tones, sampleRate)
        .soundBuffer;
      const loaded = await this.emitSettled(
        LoadAudioPlayerMessage.type.request({
          ...data,
          mixer,
          mixerGain,
          samples,
          sampleRate,
        }),
        [samples.buffer],
      );
      if (loaded && this._game.connection.epoch === epoch) {
        this._pageHolds.set(held, epoch);
      }
      return outcome(loaded);
    }
    const loaded = await this.emitSettled(
      LoadAudioPlayerMessage.type.request({ ...data, mixer, mixerGain }),
    );
    return outcome(loaded);
  }

  protected async loadAllAudio(
    dataArray: LoadAudioPlayerParams[],
  ): Promise<boolean | void> {
    await Promise.all(dataArray.map((d) => this.loadAudio(d)));
    return !dataArray.some((d) => this._loadOutcomes.get(d) === "rejected");
  }

  protected getCues(syncedTo: string) {
    const [syncedToType, syncedToName] = syncedTo?.split(".") || [];
    if (syncedToType && syncedToName) {
      return (
        this.context?.[syncedToType as keyof AudioBuiltins]?.[
          syncedToName
        ] as any
      )?.cues;
    }
    return undefined;
  }

  protected getData(
    channel: string,
    asset: unknown,
    suffix: string,
  ): LoadAudioPlayerParams | null {
    if (!asset) {
      return null;
    }
    const d: LoadAudioPlayerParams = {
      channel,
      key: "",
      type: "audio",
      name: "",
      volume: 1,
    };
    if (typeof asset === "string") {
      d.type = "audio";
      d.name = asset;
    } else if (typeof asset === "object") {
      if ("$type" in asset && typeof asset.$type === "string") {
        if (asset.$type) {
          d.type = asset.$type;
        }
      }
      if ("$name" in asset && typeof asset.$name === "string") {
        if (asset.$name) {
          d.name = asset.$name;
        }
      }
    }
    d.key = d.type + "." + d.name + suffix;
    if (d.name) {
      const resolvedAsset = getContextEntry(this.context, d.type!, d.name);
      if (resolvedAsset) {
        if ("src" in resolvedAsset && typeof resolvedAsset.src === "string") {
          d.src = resolvedAsset.src;
        }
        if (
          "volume" in resolvedAsset &&
          typeof resolvedAsset.volume === "number"
        ) {
          d.volume = resolvedAsset.volume;
        }
        if (
          "cues" in resolvedAsset &&
          Array.isArray(resolvedAsset.cues) &&
          resolvedAsset.cues.length > 0
        ) {
          d.syncedTo = `${d.type}.${d.name}`;
          d.cues = resolvedAsset.cues;
        }
        if (
          "loop" in resolvedAsset &&
          typeof resolvedAsset.loop === "boolean"
        ) {
          d.loop = resolvedAsset.loop;
        }
        if ("loop_start" in resolvedAsset) {
          d.loopStart = resolvedAsset.loop_start;
        }
        if ("loop_end" in resolvedAsset) {
          d.loopEnd = resolvedAsset.loop_end;
        }
        if (isSynth(resolvedAsset, d.type ?? "")) {
          d.synth = resolvedAsset as Synth;
        }
        d.tones = this.parseTones(d.key);
      }
    }
    return d;
  }

  protected getAudioData(
    channel: string,
    key: string,
  ): LoadAudioPlayerParams[] {
    const indexOfFirstSeparator = key.indexOf("~");
    const asset =
      indexOfFirstSeparator >= 0 ? key.slice(0, indexOfFirstSeparator) : key;
    const suffix =
      indexOfFirstSeparator >= 0 ? key.slice(indexOfFirstSeparator) : "";
    const [type, name] = asset.includes(".") ? asset.split(".") : ["", asset];
    if (!name) {
      return [];
    }
    const compiled = type
      ? getContextEntry(this.context, type, name)
      : getContextEntry(this.context, "audio", name) ||
        getContextEntry(this.context, "layered_audio", name) ||
        getContextEntry(this.context, "synth", name);
    if (!compiled) {
      return [];
    }
    if (typeof compiled !== "object") {
      return [];
    }
    if (Array.isArray(compiled)) {
      const dataArray: LoadAudioPlayerParams[] = [];
      for (const asset of compiled) {
        const d = this.getData(channel, asset, suffix);
        if (d) {
          dataArray.push(d);
        }
      }
      return dataArray;
    }
    if ("assets" in compiled && Array.isArray(compiled.assets)) {
      const dataArray: LoadAudioPlayerParams[] = [];
      for (const asset of compiled.assets) {
        const d = this.getData(channel, asset, suffix);
        if (d) {
          if (
            "cues" in compiled &&
            Array.isArray(compiled.cues) &&
            compiled.cues.length > 0
          ) {
            if (!d.cues) {
              d.syncedTo = `${compiled.$type}.${compiled.$name}`;
              d.cues = compiled.cues;
            }
          }
          dataArray.push(d);
        }
      }
      return dataArray;
    }
    const d = this.getData(channel, compiled, suffix);
    if (d) {
      return [d];
    }
    return [];
  }

  protected getAllAudioData(
    channel: string,
    keys: string[],
  ): LoadAudioPlayerParams[] {
    return keys.flatMap((n) => this.getAudioData(channel, n));
  }

  resolveLoadParams(channel: string, names: string[]): LoadAudioPlayerParams[] {
    return this.getAllAudioData(channel, names);
  }

  protected parseTones(key: string) {
    const indexOfFirstSeparator = key.indexOf("~");
    const suffix =
      indexOfFirstSeparator >= 0 ? key.slice(indexOfFirstSeparator + 1) : "";
    if (suffix) {
      return parseTones(suffix, "~");
    }
    return [];
  }

  protected process(
    channel: string,
    event: AudioInstruction,
    data?: LoadAudioPlayerParams,
  ): AudioPlayerUpdate {
    const update: AudioPlayerUpdate = {
      control: event.control as AudioPlayerUpdate["control"],
      after: event.after,
      over: event.over,
      to: event.to,
      loop: event.loop,
      now: event.now,
    };
    if (data?.key != null) {
      update.key = data.key;
    }
    if (update.control === "start") {
      update.loop ??= this.context?.channel?.[channel]?.loop || data?.loop;
    }
    return update;
  }

  protected setCurrentlyPlaying(
    channel: string,
    update: AudioPlayerUpdate,
    data?: LoadAudioPlayerParams,
  ) {
    if (update.control === "stop") {
      if (data?.key) {
        const playing = this._channelsCurrentlyPlaying.get(channel);
        playing?.delete(data.key);
      } else {
        this._channelsCurrentlyPlaying.delete(channel);
      }
    } else {
      if (data?.key) {
        const playing =
          this._channelsCurrentlyPlaying.get(channel) ?? new Map();
        this._channelsCurrentlyPlaying.set(channel, playing);
        playing.set(data.key, data);
      }
    }
  }

  protected saveChannelState(
    channel: string,
    update: AudioPlayerUpdate,
    data?: LoadAudioPlayerParams,
  ) {
    if (
      update.control === "stop" ||
      update.control === "await" ||
      (update.control === "start" && !update.loop)
    ) {
      const saved = ownEntry(this._state.channels, channel);
      if (data?.key) {
        const existingUpdateIndex = saved?.looping?.findIndex(
          (s) => s.key === data.key,
        );
        if (existingUpdateIndex != null && existingUpdateIndex >= 0) {
          saved?.looping?.splice(existingUpdateIndex, 1);
        }
      } else {
        delete saved?.looping;
      }
    } else {
      if (data?.key) {
        const existingUpdate = ownEntry(
          this._state.channels,
          channel,
        )?.looping?.find((s) => s.key === data.key);
        if (existingUpdate) {
          if (data.syncedTo != null) {
            existingUpdate.syncedTo ??= data.syncedTo;
          }
          if (update.to != null) {
            existingUpdate.to = update.to;
          }
        } else if (update.control === "start") {
          this._state.channels ??= {};
          const saved =
            ownEntry(this._state.channels, channel) ??
            setOwnEntry(this._state.channels, channel, {});
          saved.looping ??= [];
          saved.looping.push({
            key: data.key,
            syncedTo: data.syncedTo,
            to: update.to,
          });
        }
      } else {
        const playing = this._channelsCurrentlyPlaying.get(channel);
        if (playing) {
          for (const d of playing.values()) {
            this.saveChannelState(channel, update, d);
          }
        }
      }
    }
  }

  protected configure(mixer: string, gain: number) {
    this.emitSettled(
      ConfigureAudioMixerMessage.type.request({
        mixer,
        gain,
      }),
    );
  }

  schedule(
    channel: string,
    sequence: AudioInstruction[],
    autoTrigger = false,
  ): number {
    const before = autoTrigger ? undefined : this.savedChannelCopy(channel);
    const { audioToLoad, updates } = this.plan(channel, sequence);
    const id = this.scheduleTrigger(
      channel,
      audioToLoad,
      () => updates,
      autoTrigger,
    );
    if (!autoTrigger) {
      this.notePlannedFrom(id, channel, before);
    }
    return id;
  }

  scheduleWithCarried(
    channel: string,
    carried: AudioInstruction[],
    sequence: AudioInstruction[],
  ): number {
    const before = this.channelPlanState(channel);
    const carriedPlans = carried.map((event) => this.plan(channel, [event]));
    const { audioToLoad, updates } = this.plan(channel, sequence);
    const planned = this.channelPlanMark(channel);
    const startedKeys = (planUpdates: AudioPlayerUpdate[]) =>
      planUpdates.flatMap((u) => (u.control === "start" && u.key ? [u.key] : []));
    const carriedStarts = new Set(carriedPlans.flatMap((p) => startedKeys(p.updates)));
    const ownStarts = new Set(startedKeys(updates));
    const ownAudioToLoad = new Set(
      Array.from(audioToLoad).filter(
        (d) => !carriedStarts.has(d.key) || ownStarts.has(d.key),
      ),
    );
    const loads = new Map<string, { loaded: boolean; settled: boolean }>();
    const carriedAudio = new Map<string, LoadAudioPlayerParams>();
    for (const { audioToLoad: planned } of carriedPlans) {
      for (const d of planned) {
        if (!carriedAudio.has(d.key)) {
          carriedAudio.set(d.key, d);
        }
      }
    }
    const loadCarried = (d: LoadAudioPlayerParams) => {
      const load = { loaded: false, settled: false };
      loads.set(d.key, load);
      if (!this.context.system.simulating) {
        this.loadAudio(d).then((loaded) => {
          if (loads.get(d.key) === load) {
            load.loaded = loaded !== false;
            load.settled = true;
          }
        });
      }
    };
    for (const d of carriedAudio.values()) {
      loadCarried(d);
    }
    let frozen: Set<string> | null = null;
    const reloadCarried = () => {
      for (const d of carriedAudio.values()) {
        if (!frozen || frozen.has(d.key)) {
          loadCarried(d);
        }
      }
    };
    const freeze = () => {
      frozen ??= new Set(
        Array.from(loads).flatMap(([key, load]) => (load.loaded ? [key] : [])),
      );
      return frozen;
    };
    let id = 0;
    const updatesToSend = () => {
      this._carriedLoads.delete(id);
      const kept = new Set(
        Array.from(freeze()).filter((key) => loads.get(key)?.loaded),
      );
      if (kept.size === loads.size) {
        return [...carriedPlans.flatMap((p) => p.updates), ...updates];
      }
      const included = (d: LoadAudioPlayerParams) =>
        !loads.has(d.key) || kept.has(d.key) || ownStarts.has(d.key);
      const keptCarried = carried.filter(
        (_, i) =>
          carriedPlans[i]!.audioToLoad.size === 0 ||
          Array.from(carriedPlans[i]!.audioToLoad).some(included),
      );
      if (this.channelPlanMarkIs(channel, planned)) {
        this.restoreChannelPlanState(channel, before);
        const replanned = this.plan(channel, [...keptCarried, ...sequence], included);
        this._game.updateCheckpointState(this);
        return replanned.updates;
      }
      return [
        ...carriedPlans.flatMap((p) =>
          Array.from(p.audioToLoad).every(included) ? p.updates : [],
        ),
        ...updates,
      ];
    };
    id = this.scheduleTrigger(
      channel,
      ownAudioToLoad,
      updatesToSend,
      false,
      reloadCarried,
    );
    this.notePlannedFrom(id, channel, before.saved);
    this._carriedLoads.set(id, {
      settled: () => Array.from(loads.values()).every((load) => load.settled),
      failed: () =>
        Array.from(loads.values()).some((load) => load.settled && !load.loaded),
      freeze,
    });
    return id;
  }

  carriedLoadsSettled(triggerId: number): boolean {
    return this._carriedLoads.get(triggerId)?.settled() ?? true;
  }

  carriedLoadFailed(triggerId: number): boolean {
    return this._carriedLoads.get(triggerId)?.failed() ?? false;
  }

  endCarriedWait(triggerIds: number[]): void {
    for (const id of triggerIds) {
      this._carriedLoads.get(id)?.freeze();
    }
  }

  override releaseTriggers(triggerIds: number[]): void {
    for (const id of triggerIds) {
      this._triggerLoads.delete(id);
      this._carriedLoads.delete(id);
    }
    super.releaseTriggers(triggerIds);
  }

  protected scheduleTrigger(
    channel: string,
    audioToLoad: Set<LoadAudioPlayerParams>,
    updatesToSend: () => AudioPlayerUpdate[],
    autoTrigger: boolean,
    reloadAlso?: () => void,
  ): number {
    const id = this.nextTriggerId();
    if (this.context.system.simulating) {
      return id;
    }
    const trigger = (time?: number) => {
      this.update(channel, updatesToSend(), time);
    };
    if (autoTrigger) {
      const epoch = this._game.connection.epoch;
      this.loadAllAudio(Array.from(audioToLoad)).then(() => {
        this.enableTrigger(id, trigger);
        if (this.superseded(epoch)) {
          this._triggerReady.delete(id);
        } else {
          this.trigger(id);
        }
      });
      return id;
    }
    const pending: TriggerLoad = {
      audio: Array.from(audioToLoad),
      reloadAlso,
      fire: trigger,
      page: this._game.connection.page,
    };
    this._triggerLoads.set(id, pending);
    this.loadTrigger(id, pending);
    return id;
  }

  protected loadTrigger(id: number, pending: TriggerLoad): void {
    const page = this._game.connection.page;
    pending.page = page;
    this._triggerReady.delete(id);
    this.loadAllAudio(pending.audio).then(() => {
      if (
        this._triggerLoads.get(id) === pending &&
        pending.page === page &&
        this._game.connection.page === page
      ) {
        this.enableTrigger(id, pending.fire);
      }
    });
  }

  protected loadedOnPage(triggerId: number): boolean {
    const pending = this._triggerLoads.get(triggerId);
    return !pending || pending.page === this._game.connection.page;
  }

  override isReady(triggerId: number): boolean {
    const pending = this._triggerLoads.get(triggerId);
    if (pending && !this.loadedOnPage(triggerId)) {
      pending.reloadAlso?.();
      this.loadTrigger(triggerId, pending);
      return false;
    }
    return super.isReady(triggerId);
  }

  override trigger(triggerId: number, time?: number): void {
    if (!super.isReady(triggerId) || !this.loadedOnPage(triggerId)) {
      return;
    }
    this._triggerLoads.delete(triggerId);
    super.trigger(triggerId, time);
  }

  override triggerAll(triggerIds: number[], time?: number): void {
    if (
      triggerIds.every((id) => super.isReady(id) && this.loadedOnPage(id))
    ) {
      for (const id of triggerIds) {
        this.trigger(id, time);
      }
    }
  }

  protected channelPlanMark(channel: string): ChannelPlanMark {
    return {
      playingMap: this._channelsCurrentlyPlaying,
      state: this._state,
      plans: this._plans.get(channel) ?? 0,
    };
  }

  protected channelPlanMarkIs(channel: string, mark: ChannelPlanMark) {
    return (
      this._channelsCurrentlyPlaying === mark.playingMap &&
      this._state === mark.state &&
      (this._plans.get(channel) ?? 0) === mark.plans
    );
  }

  protected channelPlanState(channel: string): ChannelPlanState {
    const playing = this._channelsCurrentlyPlaying.get(channel);
    return {
      playing: playing ? new Map(playing) : undefined,
      saved: this.savedChannelCopy(channel),
    };
  }

  protected restoreChannelPlanState(channel: string, before: ChannelPlanState) {
    if (before.playing) {
      this._channelsCurrentlyPlaying.set(channel, new Map(before.playing));
    } else {
      this._channelsCurrentlyPlaying.delete(channel);
    }
    if (before.saved) {
      this._state.channels ??= {};
      setOwnEntry(
        this._state.channels,
        channel,
        JSON.parse(JSON.stringify(before.saved)),
      );
    } else if (this._state.channels) {
      delete this._state.channels[channel];
    }
  }

  protected plan(
    channel: string,
    sequence: AudioInstruction[],
    included: (d: LoadAudioPlayerParams) => boolean = () => true,
  ): { audioToLoad: Set<LoadAudioPlayerParams>; updates: AudioPlayerUpdate[] } {
    this._plans.set(channel, (this._plans.get(channel) ?? 0) + 1);
    const audioToLoad = new Set<LoadAudioPlayerParams>();
    const updates: AudioPlayerUpdate[] = [];
    for (const e of sequence) {
      const event = { ...e };
      if (event.control === "queue") {
        const awaitUpdate: AudioPlayerUpdate = {
          control: "await",
          after: event.after,
          over: event.over,
          loop: false,
          now: event.now,
        };
        this.setCurrentlyPlaying(channel, awaitUpdate);
        this.saveChannelState(channel, awaitUpdate);
        updates.push(awaitUpdate);
        event.control = "start";
      }
      if (event.control === "play") {
        const playBehavior =
          this.context?.channel?.[channel]?.play_behavior ||
          this.context?.channel?.["$default"]?.play_behavior;
        if (playBehavior === "replace") {
          const stopUpdate: AudioPlayerUpdate = {
            control: "stop",
            after: event.after,
            over: event.over,
            now: event.now,
          };
          const playing = this._channelsCurrentlyPlaying.get(channel);
          if (playing) {
            for (const d of playing.values()) {
              this.setCurrentlyPlaying(channel, stopUpdate, d);
              this.saveChannelState(channel, stopUpdate, d);
              updates.push(stopUpdate);
            }
          }
        }
        event.control = "start";
      }
      if (event.assets && event.assets.length > 0) {
        for (const d of this.getAllAudioData(channel, event.assets)) {
          if (!included(d)) {
            continue;
          }
          const update = this.process(channel, event, d);
          if (update.control !== "stop") {
            audioToLoad.add(d);
          }
          this.setCurrentlyPlaying(channel, update, d);
          this.saveChannelState(channel, update, d);
          updates.push(update);
        }
      } else {
        const update = this.process(channel, event);
        const playing = this._channelsCurrentlyPlaying.get(channel);
        if (playing) {
          for (const d of playing.values()) {
            this.setCurrentlyPlaying(channel, update, d);
            this.saveChannelState(channel, update, d);
            updates.push(update);
          }
        }
      }
    }
    return { audioToLoad, updates };
  }

  stopChannel(channel: string, after?: number, over?: number, now?: boolean) {
    return this.schedule(
      channel,
      [
        {
          control: "stop",
          after,
          over,
          now,
        },
      ],
      true,
    );
  }

  fadeChannel(
    channel: string,
    to: number,
    after?: number,
    over?: number,
    now?: boolean,
  ) {
    return this.schedule(
      channel,
      [
        {
          control: "fade",
          to: to,
          after,
          over,
          now,
        },
      ],
      true,
    );
  }
}
