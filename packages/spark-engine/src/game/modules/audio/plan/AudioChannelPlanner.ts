import type { AudioInstruction } from "../../../core/types/Instruction";
import { ownEntry, setOwnEntry } from "../../../core/utils/ownEntry";
import type { AudioCatalogPort } from "../catalog/AudioAssetCatalog";
import type { AudioBuiltins } from "../types/AudioBuiltins";
import type { AudioPlayerUpdate } from "../types/AudioPlayerUpdate";
import type { ChannelState } from "../types/ChannelState";
import type { LoadAudioPlayerParams } from "../types/LoadAudioPlayerParams";

export interface AudioState {
  channels?: Record<string, ChannelState>;
}

export interface ChannelPlanMark {
  playingMap: Map<string, Map<string, LoadAudioPlayerParams>>;
  state: AudioState;
  plans: number;
}

export interface ChannelPlanState {
  playing: Map<string, LoadAudioPlayerParams> | undefined;
  saved: ChannelState | undefined;
}

export interface AudioChannelPlannerOptions {
  catalog: AudioCatalogPort;
  getContext: () => Partial<AudioBuiltins> | undefined;
  getState?: () => AudioState;
  setCurrentlyPlaying?: (
    channel: string,
    update: AudioPlayerUpdate,
    data?: LoadAudioPlayerParams,
  ) => void;
  plan?: (
    channel: string,
    sequence: AudioInstruction[],
    included?: (d: LoadAudioPlayerParams) => boolean,
  ) => { audioToLoad: Set<LoadAudioPlayerParams>; updates: AudioPlayerUpdate[] };
}

export class AudioChannelPlanner {
  private readonly _catalog: AudioCatalogPort;
  private readonly _getContext: () => Partial<AudioBuiltins> | undefined;
  private readonly _getState?: () => AudioState;
  private readonly _setCurrentlyPlayingHook?: (
    channel: string,
    update: AudioPlayerUpdate,
    data?: LoadAudioPlayerParams,
  ) => void;
  private readonly _planHook?: (
    channel: string,
    sequence: AudioInstruction[],
    included?: (d: LoadAudioPlayerParams) => boolean,
  ) => { audioToLoad: Set<LoadAudioPlayerParams>; updates: AudioPlayerUpdate[] };

  private _ownedState: AudioState = {};

  private _channelsCurrentlyPlaying: Map<
    string,
    Map<string, LoadAudioPlayerParams>
  > = new Map();

  private _pagePlaying?: Map<string, Map<string, LoadAudioPlayerParams>>;

  private _plans = new Map<string, number>();

  constructor(options: AudioChannelPlannerOptions) {
    this._catalog = options.catalog;
    this._getContext = options.getContext;
    this._getState = options.getState;
    this._setCurrentlyPlayingHook = options.setCurrentlyPlaying;
    this._planHook = options.plan;
  }

  get state(): AudioState {
    return this._getState ? this._getState() : this._ownedState;
  }

  get channelsCurrentlyPlaying(): Map<
    string,
    Map<string, LoadAudioPlayerParams>
  > {
    return this._channelsCurrentlyPlaying;
  }

  set channelsCurrentlyPlaying(
    value: Map<string, Map<string, LoadAudioPlayerParams>>,
  ) {
    this._channelsCurrentlyPlaying = value;
  }

  private recordCurrentlyPlaying(
    channel: string,
    update: AudioPlayerUpdate,
    data?: LoadAudioPlayerParams,
  ): void {
    if (this._setCurrentlyPlayingHook) {
      this._setCurrentlyPlayingHook(channel, update, data);
      return;
    }
    this.setCurrentlyPlaying(channel, update, data);
  }

  onReset(): void {
    this._channelsCurrentlyPlaying = new Map();
    if (!this._getState) {
      this._ownedState = {};
    }
  }

  onReplay(): void {
    this._pagePlaying = this._channelsCurrentlyPlaying;
    this._channelsCurrentlyPlaying = this.playingFromState();
  }

  onLoad(replaying: boolean): void {
    if (replaying) {
      this._channelsCurrentlyPlaying = this.playingFromState();
    }
  }

  onReplayEnd(): void {
    this._channelsCurrentlyPlaying = this._pagePlaying ?? new Map();
    this._pagePlaying = undefined;
  }

  savedChannelCopy(channel: string): ChannelState | undefined {
    const saved = ownEntry(this.state.channels, channel);
    return saved ? (JSON.parse(JSON.stringify(saved)) as ChannelState) : undefined;
  }

  savedLoops(
    channel: string,
    awaitingStart?: ReadonlyMap<string, ChannelState | undefined>,
  ): ChannelState["looping"] {
    if (awaitingStart?.has(channel)) {
      return awaitingStart.get(channel)?.looping;
    }
    return ownEntry(this.state.channels, channel)?.looping;
  }

  savedChannels(
    awaitingStart?: ReadonlyMap<string, ChannelState | undefined>,
  ): string[] {
    return Array.from(
      new Set([
        ...Object.keys(this.state.channels ?? {}),
        ...(awaitingStart ? awaitingStart.keys() : []),
      ]),
    );
  }

  loopsHeld(
    awaitingStart?: ReadonlyMap<string, ChannelState | undefined>,
  ): Map<string, Map<string, number | undefined>> {
    const held = new Map<string, Map<string, number | undefined>>();
    for (const channel of this.savedChannels(awaitingStart)) {
      const keys = new Map<string, number | undefined>();
      for (const { key, to } of this.savedLoops(channel, awaitingStart) ?? []) {
        if (key) {
          keys.set(key, to);
        }
      }
      held.set(channel, keys);
    }
    return held;
  }

  playingFromState(): Map<string, Map<string, LoadAudioPlayerParams>> {
    const playing = new Map<string, Map<string, LoadAudioPlayerParams>>();
    for (const [channel, channelState] of Object.entries(
      this.state.channels ?? {},
    )) {
      for (const { key } of channelState?.looping ?? []) {
        if (!key) {
          continue;
        }
        for (const d of this._catalog.getAudioData(channel, key)) {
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

  refreshCurrentlyPlaying(): void {
    this._channelsCurrentlyPlaying = this.playingFromState();
  }

  recordBeat(
    audio: Record<string, AudioInstruction[]> | undefined,
  ): LoadAudioPlayerParams[] {
    this._channelsCurrentlyPlaying = this.playingFromState();
    const starting: LoadAudioPlayerParams[] = [];
    for (const [channel, sequence] of Object.entries(audio ?? {})) {
      const { audioToLoad } = this._planHook
        ? this._planHook(channel, sequence)
        : this.plan(channel, sequence);
      starting.push(...audioToLoad);
    }
    this._channelsCurrentlyPlaying = this.playingFromState();
    return starting;
  }

  previewBeat(audio: Record<string, AudioInstruction[]> | undefined): {
    looping: Map<string, NonNullable<ChannelState["looping"]>>;
    starting: LoadAudioPlayerParams[];
  } {
    const state = this.state;
    const { channels } = state;
    const playing = this._channelsCurrentlyPlaying;
    const plans = this._plans;
    if (channels) {
      state.channels = JSON.parse(JSON.stringify(channels)) as Record<string, ChannelState>;
    }
    this._plans = new Map(plans);
    try {
      const starting = this.recordBeat(audio);
      const looping = new Map(
        this.savedChannels().map((channel) => [channel, this.savedLoops(channel) ?? []]),
      );
      return { looping, starting };
    } finally {
      if (channels) {
        state.channels = channels;
      } else {
        delete state.channels;
      }
      this._channelsCurrentlyPlaying = playing;
      this._plans = plans;
    }
  }

  process(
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
      update.loop ??=
        ownEntry(this._getContext()?.channel, channel)?.loop || data?.loop;
    }
    return update;
  }

  setCurrentlyPlaying(
    channel: string,
    update: AudioPlayerUpdate,
    data?: LoadAudioPlayerParams,
  ): void {
    if (update.control === "stop") {
      if (data?.key) {
        this._channelsCurrentlyPlaying.get(channel)?.delete(data.key);
      } else {
        this._channelsCurrentlyPlaying.delete(channel);
      }
      return;
    }
    if (data?.key) {
      const playing =
        this._channelsCurrentlyPlaying.get(channel) ?? new Map();
      this._channelsCurrentlyPlaying.set(channel, playing);
      playing.set(data.key, data);
    }
  }

  private removeSavedLoop(channel: string, key?: string): void {
    const saved = ownEntry(this.state.channels, channel);
    if (key) {
      const existingIndex = saved?.looping?.findIndex((s) => s.key === key);
      if (existingIndex != null && existingIndex >= 0) {
        saved?.looping?.splice(existingIndex, 1);
      }
    } else {
      delete saved?.looping;
    }
  }

  private upsertSavedLoop(
    channel: string,
    update: AudioPlayerUpdate,
    data: LoadAudioPlayerParams,
  ): void {
    const state = this.state;
    const existingUpdate = ownEntry(state.channels, channel)?.looping?.find(
      (s) => s.key === data.key,
    );
    if (existingUpdate) {
      if (data.syncedTo != null) {
        existingUpdate.syncedTo ??= data.syncedTo;
      }
      if (update.to != null) {
        existingUpdate.to = update.to;
      }
    } else if (update.control === "start") {
      state.channels ??= {};
      const saved =
        ownEntry(state.channels, channel) ??
        setOwnEntry(state.channels, channel, {});
      saved.looping ??= [];
      saved.looping.push({
        key: data.key,
        syncedTo: data.syncedTo,
        to: update.to,
      });
    }
  }

  saveChannelState(
    channel: string,
    update: AudioPlayerUpdate,
    data?: LoadAudioPlayerParams,
  ): void {
    if (
      update.control === "stop" ||
      update.control === "await" ||
      (update.control === "start" && !update.loop)
    ) {
      this.removeSavedLoop(channel, data?.key);
      return;
    }
    if (data?.key) {
      this.upsertSavedLoop(channel, update, data);
      return;
    }
    const playing = this._channelsCurrentlyPlaying.get(channel);
    if (playing) {
      for (const d of playing.values()) {
        this.saveChannelState(channel, update, d);
      }
    }
  }

  channelPlanMark(channel: string): ChannelPlanMark {
    return {
      playingMap: this._channelsCurrentlyPlaying,
      state: this.state,
      plans: this._plans.get(channel) ?? 0,
    };
  }

  channelPlanMarkIs(channel: string, mark: ChannelPlanMark): boolean {
    return (
      this._channelsCurrentlyPlaying === mark.playingMap &&
      this.state === mark.state &&
      (this._plans.get(channel) ?? 0) === mark.plans
    );
  }

  channelPlanState(channel: string): ChannelPlanState {
    const playing = this._channelsCurrentlyPlaying.get(channel);
    return {
      playing: playing ? new Map(playing) : undefined,
      saved: this.savedChannelCopy(channel),
    };
  }

  restoreChannelPlanState(channel: string, before: ChannelPlanState): void {
    if (before.playing) {
      this._channelsCurrentlyPlaying.set(channel, new Map(before.playing));
    } else {
      this._channelsCurrentlyPlaying.delete(channel);
    }
    const state = this.state;
    if (before.saved) {
      state.channels ??= {};
      setOwnEntry(
        state.channels,
        channel,
        JSON.parse(JSON.stringify(before.saved)) as ChannelState,
      );
    } else if (state.channels && ownEntry(state.channels, channel) !== undefined) {
      delete state.channels[channel];
    }
  }

  private applyControlPreamble(
    channel: string,
    event: AudioInstruction,
    updates: AudioPlayerUpdate[],
  ): void {
    if (event.control === "queue") {
      const awaitUpdate: AudioPlayerUpdate = {
        control: "await",
        after: event.after,
        over: event.over,
        loop: false,
        now: event.now,
      };
      this.recordCurrentlyPlaying(channel, awaitUpdate);
      this.saveChannelState(channel, awaitUpdate);
      updates.push(awaitUpdate);
      event.control = "start";
    }
    if (event.control === "play") {
      const context = this._getContext();
      const playBehavior =
        ownEntry(context?.channel, channel)?.play_behavior ||
        ownEntry(context?.channel, "$default")?.play_behavior;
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
            this.recordCurrentlyPlaying(channel, stopUpdate, d);
            this.saveChannelState(channel, stopUpdate, d);
            updates.push(stopUpdate);
          }
        }
      }
      event.control = "start";
    }
  }

  plan(
    channel: string,
    sequence: AudioInstruction[],
    included: (d: LoadAudioPlayerParams) => boolean = () => true,
  ): { audioToLoad: Set<LoadAudioPlayerParams>; updates: AudioPlayerUpdate[] } {
    this._plans.set(channel, (this._plans.get(channel) ?? 0) + 1);
    const audioToLoad = new Set<LoadAudioPlayerParams>();
    const updates: AudioPlayerUpdate[] = [];
    for (const e of sequence) {
      const event = { ...e };
      this.applyControlPreamble(channel, event, updates);
      if (event.assets && event.assets.length > 0) {
        for (const d of this._catalog.getAllAudioData(channel, event.assets)) {
          if (!included(d)) {
            continue;
          }
          const update = this.process(channel, event, d);
          if (update.control !== "stop") {
            audioToLoad.add(d);
          }
          this.recordCurrentlyPlaying(channel, update, d);
          this.saveChannelState(channel, update, d);
          updates.push(update);
        }
      } else {
        const update = this.process(channel, event);
        const playing = this._channelsCurrentlyPlaying.get(channel);
        if (playing) {
          for (const d of playing.values()) {
            this.recordCurrentlyPlaying(channel, update, d);
            this.saveChannelState(channel, update, d);
            updates.push(update);
          }
        }
      }
    }
    return { audioToLoad, updates };
  }
}
