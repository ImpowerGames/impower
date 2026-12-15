import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { AudioInstruction } from "../../../core/types/Instruction";
import type { SettledLoop, StoppedLoop } from "../../../core/types/RunHistory";
import type { AudioCatalogPort } from "../catalog/AudioAssetCatalog";
import { SynthBuffer } from "../classes/helpers/SynthBuffer";
import { AudioClockMessage } from "../classes/messages/AudioClockMessage";
import { AudioReleasedMessage } from "../classes/messages/AudioReleasedMessage";
import { AudioSampleRateMessage } from "../classes/messages/AudioSampleRateMessage";
import { ConfigureAudioMixerMessage } from "../classes/messages/ConfigureAudioMixerMessage";
import { LoadAudioPlayerMessage } from "../classes/messages/LoadAudioPlayerMessage";
import { UpdateAudioPlayersMessage } from "../classes/messages/UpdateAudioPlayersMessage";
import type {
  AudioChannelPlanner,
  ChannelPlanMark,
  ChannelPlanState,
} from "../plan/AudioChannelPlanner";
import type { AudioPlayerUpdate } from "../types/AudioPlayerUpdate";
import type { ChannelState } from "../types/ChannelState";
import type { LoadAudioPlayerParams } from "../types/LoadAudioPlayerParams";
import type { Mixer } from "../types/Mixer";
import { AudioLoadLimit, type AudioLoad, type AudioWaitListener } from "./AudioLoadLimit";

const BEAT_SCOPED_CHANNELS = new Set(["sound", "voice"]);

export interface AudibleLoop {
  to: number | undefined;
  looping: boolean;
}

export interface TriggerLoad {
  audio: LoadAudioPlayerParams[];
  loading: Map<string, Promise<unknown>>;
  reloadAlso?: () => void;
  fire: (time?: number) => void;
  page: number;
}

interface PlannedFrom {
  channel: string;
  saved: ChannelState | undefined;
}

interface CarriedLoadHandle {
  settled: () => boolean;
  failed: () => boolean;
  freeze: () => Set<string>;
}

interface CarriedLoadTracker extends CarriedLoadHandle {
  loads: Map<string, { loaded: boolean; settled: boolean }>;
  reloadCarried: () => void;
}

type PlanResult = { audioToLoad: Set<LoadAudioPlayerParams>; updates: AudioPlayerUpdate[] };

interface CarriedResolutionContext {
  getId: () => number;
  channel: string;
  carried: AudioInstruction[];
  sequence: AudioInstruction[];
  before: ChannelPlanState;
  planned: ChannelPlanMark;
  carriedPlans: PlanResult[];
  updates: AudioPlayerUpdate[];
  ownStarts: ReadonlySet<string>;
  tracker: CarriedLoadTracker;
}

interface RestorableEntry {
  update: AudioPlayerUpdate;
  data: LoadAudioPlayerParams[];
}

interface RestoreLoadItem extends RestorableEntry {
  loaded: boolean;
  failed: boolean;
  promise: Promise<void>;
}

export interface AudioTransportHost {
  catalog: AudioCatalogPort;
  planner: AudioChannelPlanner;
  isPreviewing(): boolean;
  isPreviewAudio(): boolean;
  isSimulating(): boolean;
  getEpoch(): number;
  getPage(): number;
  superseded(epoch: number): boolean;
  getBeatTimeoutSeconds(): number;
  setTimeout(handler: () => void, timeoutMs: number): unknown;
  emitSettled<M extends string, P, R>(
    msg: RequestMessage<M, P, R>,
    transfer?: ArrayBuffer[],
  ): Promise<R | undefined>;
  update(channel: string, updates: AudioPlayerUpdate[], time?: number): void;
  configure?(mixer: string, gain: number): void;
  loadAudio(data: LoadAudioPlayerParams): Promise<boolean>;
  loadAllAudio(dataArray: LoadAudioPlayerParams[]): Promise<boolean | void>;
  setCurrentlyPlaying?(channel: string, update: AudioPlayerUpdate, data?: LoadAudioPlayerParams): void;
  plan?(
    channel: string,
    sequence: AudioInstruction[],
    included?: (d: LoadAudioPlayerParams) => boolean,
  ): PlanResult;
  updateCheckpointState(): void;
  nextTriggerId(): number;
  enableTrigger(triggerId: number, callback?: (time?: number) => void): void;
  deleteTriggerReady(triggerId: number): void;
  isBaseTriggerReady(triggerId: number): boolean;
  fireBaseTrigger(triggerId: number, time?: number): void;
  trigger(triggerId: number, time?: number): void;
}

const startedKeysOf = (planUpdates: AudioPlayerUpdate[]): string[] =>
  planUpdates.flatMap((u) => (u.control === "start" && u.key ? [u.key] : []));

export class AudioPlaybackTransport {
  private readonly _host: AudioTransportHost;

  private _outputLatency = 0;
  private _pageHears = false;
  private _sampleRate?: number;
  private _pageHolds = new Map<string, number>();
  private _triggerLoads = new Map<number, TriggerLoad>();
  private _audible = new Map<string, Map<string, AudibleLoop>>();
  private _sounding = new Map<string, Set<string>>();
  private _loopStartEpochs = new Map<string, number>();
  private _loadOutcomes = new WeakMap<LoadAudioPlayerParams, "loaded" | "empty" | "rejected">();
  private _carriedLoads = new Map<number, CarriedLoadHandle>();
  private _plannedFrom = new Map<number, PlannedFrom>();
  private _awaitingStart = new Map<string, ChannelState | undefined>();
  private _awaitingTriggers = new Set<number>();
  private _beatWait?: { end: () => void };
  private readonly _limit: AudioLoadLimit;

  constructor(host: AudioTransportHost) {
    this._host = host;
    this._limit = new AudioLoadLimit((handler, timeoutMs) => host.setTimeout(handler, timeoutMs));
  }

  get outputLatency(): number {
    return this._outputLatency;
  }

  get triggerLoads(): Map<number, TriggerLoad> {
    return this._triggerLoads;
  }

  get awaitingStart(): ReadonlyMap<string, ChannelState | undefined> {
    return this._awaitingStart;
  }

  private planChannel(
    channel: string,
    sequence: AudioInstruction[],
    included?: (d: LoadAudioPlayerParams) => boolean,
  ): PlanResult {
    return this._host.plan
      ? this._host.plan(channel, sequence, included)
      : this._host.planner.plan(channel, sequence, included);
  }

  private recordPlaying(channel: string, update: AudioPlayerUpdate, data?: LoadAudioPlayerParams): void {
    if (this._host.setCurrentlyPlaying) {
      this._host.setCurrentlyPlaying(channel, update, data);
    } else {
      this._host.planner.setCurrentlyPlaying(channel, update, data);
    }
  }

  onReceiveNotification(msg: NotificationMessage): void {
    if (AudioClockMessage.type.isNotification(msg)) {
      this._outputLatency = msg.params.outputLatency;
      const hears = msg.params.contextTime != null;
      if (hears && !this._pageHears && this._host.isPreviewing()) {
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

  forgetAwaitedStarts(): void {
    this._plannedFrom = new Map();
    this._awaitingStart = new Map();
    this._awaitingTriggers = new Set();
  }

  onReset(): void {
    this._audible = new Map();
    this._sounding = new Map();
    this._loopStartEpochs = new Map();
    this._carriedLoads = new Map();
    this.forgetAwaitedStarts();
  }

  onLoad(): void {
    this.forgetAwaitedStarts();
  }

  onConnected(): void {
    if (!this._host.isPreviewing()) {
      this.forgetHeard();
    }
  }

  async onRestore(mixers: Record<string, Mixer> | undefined): Promise<void> {
    if (mixers) {
      for (const [k, v] of Object.entries(mixers)) {
        if (this._host.configure) {
          this._host.configure(k, v.gain);
        } else {
          this.configure(k, v.gain);
        }
      }
    }
    if (!this._host.isPreviewing()) {
      const channels = this._host.planner.savedChannels(this._awaitingStart);
      await Promise.all(channels.map((channel) => this.restoreChannel(channel)));
    }
  }

  silence(): void {
    this._beatWait?.end();
    this._beatWait = undefined;
    const channels = new Set([
      ...this._audible.keys(),
      ...this._sounding.keys(),
      ...this._host.planner.channelsCurrentlyPlaying.keys(),
    ]);
    for (const channel of channels) {
      this._host.update(channel, [{ control: "stop", now: true }]);
    }
    this.forgetHeard();
  }

  settlePreview(): void {
    if (!this._host.isPreviewAudio()) {
      return;
    }
    if (this._host.planner.channelsCurrentlyPlaying.get("typewriter")?.size) {
      this._host.update("typewriter", [{ control: "stop", now: true }]);
    }
    this.settleLoops(this.loopsPlaying());
  }

  private muted(): boolean {
    return this._host.isPreviewing() && !this._host.isPreviewAudio();
  }

  private notePlannedFrom(triggerId: number, channel: string, saved: ChannelState | undefined): void {
    if (!this._host.isSimulating()) {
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

  private heldFade(
    key: string,
    loop: AudibleLoop | undefined,
    keys: ReadonlyMap<string, number | undefined>,
  ): AudioPlayerUpdate | undefined {
    if (!loop?.looping || !keys.has(key)) {
      return undefined;
    }
    const to = keys.get(key) ?? 1;
    return to !== (loop.to ?? 1) ? { control: "fade", key, to, now: true } : undefined;
  }

  settleChannels(channels: string[]): void {
    if (channels.length === 0 || this._host.isSimulating() || this.muted()) {
      return;
    }
    const held = this._host.planner.loopsHeld(this._awaitingStart);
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
        this._host.update(channel, fades);
      }
      const silent = new Set([...keys.keys()].filter((key) => !audible?.get(key)?.looping));
      if (silent.size > 0) {
        void this.restoreChannel(channel, silent, replaced);
      } else if (replaced.length > 0) {
        this._host.update(
          channel,
          replaced.map((key) => ({ control: "stop", key, now: true })),
        );
      }
    }
  }

  loopsPlaying(): Map<string, Map<string, AudibleLoop>> {
    return new Map(
      [...this._audible].map(([channel, keys]) => [
        channel,
        new Map([...keys].map(([key, loop]) => [key, { ...loop }])),
      ]),
    );
  }

  private stopUnheldSounding(
    held: ReadonlyMap<string, ReadonlyMap<string, number | undefined>>,
    before: ReadonlyMap<string, ReadonlyMap<string, AudibleLoop>>,
  ): void {
    for (const [channel, keys] of this._sounding) {
      const stops: AudioPlayerUpdate[] = [];
      for (const key of keys) {
        if (!held.get(channel)?.has(key) && !before.get(channel)?.has(key)) {
          stops.push({ control: "stop", key, now: true });
        }
      }
      if (stops.length > 0) {
        this._host.update(channel, stops);
      }
    }
  }

  settleLoops(
    before: ReadonlyMap<string, ReadonlyMap<string, AudibleLoop>>,
  ): { loops: SettledLoop[]; stoppedLoops: StoppedLoop[] } {
    const held = this._host.planner.loopsHeld(this._awaitingStart);
    this.stopUnheldSounding(held, before);
    this._host.planner.refreshCurrentlyPlaying();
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
        this._host.update(channel, stops);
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
          if (fade) fades.push(fade);
        } else if (audible) {
          loops.push({ channel, key, play: "continue" });
          starts.add(key);
        } else {
          loops.push({ channel, key, play: "start" });
          starts.add(key);
        }
      }
      if (fades.length > 0) this._host.update(channel, fades);
      if (starts.size > 0) void this.restoreChannel(channel, starts);
    }
    return { loops, stoppedLoops };
  }

  restartPending(): void {
    const channels = this._host.planner.savedChannels(this._awaitingStart);
    const held = this._host.planner.loopsHeld(this._awaitingStart);
    for (const channel of channels) {
      const keys = held.get(channel) ?? new Map<string, number | undefined>();
      const audible = this._audible.get(channel);
      const silent = new Set([...keys.keys()].filter((key) => !audible?.get(key)?.looping));
      if (silent.size > 0) {
        void this.restoreChannel(channel, silent);
      }
    }
  }

  whenBeatAudioLoaded(
    audio: Record<string, AudioInstruction[]> | undefined,
    playing: boolean,
    timeoutSeconds: number,
  ): Promise<void> | undefined {
    this._beatWait = undefined;
    if (!this._host.isPreviewing() || !this._host.isPreviewAudio()) {
      return undefined;
    }
    const { looping, starting } = this._host.planner.previewBeat(audio);
    const wanted = new Map<string, LoadAudioPlayerParams>();
    const want = (d: LoadAudioPlayerParams) => {
      if (!this._limit.hasGivenUp(d)) wanted.set(`${d.channel}/${d.key}`, d);
    };
    for (const [channel, loops] of looping) {
      for (const loop of loops) {
        if (loop.key && !this._audible.get(channel)?.get(loop.key)?.looping) {
          this.loopData(channel, loop).forEach(want);
        }
      }
    }
    if (playing) {
      starting.forEach(want);
    }
    if (wanted.size === 0) {
      return undefined;
    }
    return new Promise((resolve) => {
      const wait = { end: resolve };
      this._beatWait = wait;
      this._limit.whenSettled(
        [...wanted.values()].map((d) => this.startLoad(d)),
        timeoutSeconds,
        resolve,
        this.waitListener(() => this._beatWait === wait),
      );
    });
  }

  private waitListener(wanted: () => boolean): AudioWaitListener {
    const epoch = this._host.getEpoch();
    const page = this._host.getPage();
    return {
      current: () => !this._host.superseded(epoch) && this._host.getPage() === page,
      wanted,
    };
  }

  private startLoad(d: LoadAudioPlayerParams): AudioLoad {
    return { data: [d], promise: this._host.loadAllAudio([d]) };
  }

  private loopData(
    channel: string,
    loop: NonNullable<ChannelState["looping"]>[number],
  ): LoadAudioPlayerParams[] {
    const dataArray = loop.key ? this._host.catalog.getAudioData(channel, loop.key) : [];
    const cues = loop.syncedTo ? this._host.catalog.getCues(loop.syncedTo) : undefined;
    if (cues) {
      for (const d of dataArray) d.cues = cues;
    }
    return dataArray;
  }

  private collectRestorableEntries(channel: string, only?: ReadonlySet<string>): RestorableEntry[] {
    const restored: RestorableEntry[] = [];
    const awaiting = this._awaitingStart.has(channel);
    const looping = this._host.planner.savedLoops(channel, this._awaitingStart);
    for (const state of looping ?? []) {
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
      const dataArray = this.loopData(channel, state);
      for (const d of dataArray) {
        if (!awaiting) {
          this.recordPlaying(channel, update, d);
        }
      }
      restored.push({ update, data: dataArray });
    }
    return restored;
  }

  private startRestoreLoads(
    entries: RestorableEntry[],
    wanted: () => boolean,
  ): {
    loading: RestoreLoadItem[];
    settled: Promise<unknown>;
  } {
    const loading: RestoreLoadItem[] = entries.map((entry) => {
      const item: RestoreLoadItem = { ...entry, loaded: false, failed: false, promise: Promise.resolve() };
      item.promise = this._host.loadAllAudio(entry.data).then((answered) => {
        item.loaded = true;
        item.failed = answered === false;
      });
      return item;
    });
    return {
      loading,
      settled: new Promise<void>((resolve) => {
        this._limit.whenSettled(
          loading,
          this._host.getBeatTimeoutSeconds(),
          resolve,
          this.waitListener(wanted),
        );
      }),
    };
  }

  private resolveStartableRestore(
    channel: string,
    epoch: number,
    item: RestoreLoadItem,
  ): AudioPlayerUpdate | undefined {
    if (item.failed) return undefined;
    const playing = this._host.planner.channelsCurrentlyPlaying.get(channel);
    if (
      !this._awaitingStart.has(channel) &&
      item.data.length > 0 &&
      !item.data.some((d) => d.key && playing?.has(d.key))
    ) {
      return undefined;
    }
    if (!item.update.key) return item.update;
    if (
      this._audible.get(channel)?.get(item.update.key)?.looping &&
      this._loopStartEpochs.get(`${channel}/${item.update.key}`) === epoch
    ) {
      return undefined;
    }
    const held = this._host.planner.loopsHeld(this._awaitingStart).get(channel);
    if (!held?.has(item.update.key)) return undefined;
    return { ...item.update, to: held.get(item.update.key) ?? 1 };
  }

  async restoreChannel(
    channel: string,
    only?: ReadonlySet<string>,
    replaced: readonly string[] = [],
  ): Promise<void> {
    const epoch = this._host.getEpoch();
    const entries = this.collectRestorableEntries(channel, only);
    if (this.muted()) return;
    const { loading, settled } = this.startRestoreLoads(entries, () => {
      const held = this._host.planner.loopsHeld(this._awaitingStart).get(channel);
      return !this.muted() && entries.some(({ update }) => !update.key || held?.has(update.key));
    });
    await settled;
    if (this._host.superseded(epoch) || this.muted()) return;
    let stopsSent = false;
    const withStops = (starts: AudioPlayerUpdate[]): AudioPlayerUpdate[] => {
      if (stopsSent || starts.length === 0) return starts;
      stopsSent = true;
      const held = this._host.planner.loopsHeld(this._awaitingStart).get(channel);
      const audible = this._audible.get(channel);
      const stops: AudioPlayerUpdate[] = replaced
        .filter((key) => !held?.has(key) && audible?.get(key)?.looping)
        .map((key) => ({ control: "stop", key, now: true }));
      return [...stops, ...starts];
    };
    const readyUpdates = loading
      .filter(({ loaded }) => loaded)
      .map((item) => this.resolveStartableRestore(channel, epoch, item))
      .filter((update): update is AudioPlayerUpdate => update != null);
    this._host.update(channel, withStops(readyUpdates));
    for (const late of loading.filter(({ loaded }) => !loaded)) {
      void late.promise.then(() => {
        if (this._host.superseded(epoch) || this.muted()) return;
        const update = this.resolveStartableRestore(channel, epoch, late);
        if (update) this._host.update(channel, withStops([update]));
      });
    }
  }

  private noteSounding(channel: string, updates: AudioPlayerUpdate[]): void {
    if (!BEAT_SCOPED_CHANNELS.has(channel)) return;
    let sounding = this._sounding.get(channel);
    for (const update of updates) {
      if (update.control === "stop") {
        if (update.key) sounding?.delete(update.key);
        else sounding?.clear();
      } else if (update.control === "start" && update.key) {
        if (!sounding) {
          sounding = new Set();
          this._sounding.set(channel, sounding);
        }
        sounding.add(update.key);
      }
    }
  }

  private applyAudibleStart(channel: string, update: AudioPlayerUpdate): void {
    if (!update.key) return;
    let audible = this._audible.get(channel);
    if (update.loop) {
      if (!audible) {
        audible = new Map();
        this._audible.set(channel, audible);
      }
      audible.set(update.key, { to: update.to, looping: true });
      this._loopStartEpochs.set(`${channel}/${update.key}`, this._host.getEpoch());
    } else if (update.loop === false) {
      const loop = audible?.get(update.key);
      if (loop) loop.looping = false;
    }
  }

  hear(channel: string, updates: AudioPlayerUpdate[]): void {
    this.noteSounding(channel, updates);
    for (const update of updates) {
      const audible = this._audible.get(channel);
      if (update.control === "stop") {
        for (const key of update.key ? [update.key] : [...(audible?.keys() ?? [])]) {
          this._loopStartEpochs.delete(`${channel}/${key}`);
        }
        if (update.key) audible?.delete(update.key);
        else audible?.clear();
      } else if (update.control === "start") {
        this.applyAudibleStart(channel, update);
      } else if (update.control === "fade") {
        for (const key of update.key ? [update.key] : [...(audible?.keys() ?? [])]) {
          const loop = audible?.get(key);
          if (loop) loop.to = update.to;
        }
      } else if (update.control === "await") {
        for (const loop of audible?.values() ?? []) {
          loop.looping = false;
        }
      }
    }
  }

  sendUpdate(channel: string, updates: AudioPlayerUpdate[], time?: number): void {
    this.hear(channel, updates);
    void this._host.emitSettled(
      UpdateAudioPlayersMessage.type.request({
        channel,
        updates,
        ...(time != null ? { time } : {}),
      }),
    );
  }

  configure(mixer: string, gain: number): void {
    void this._host.emitSettled(ConfigureAudioMixerMessage.type.request({ mixer, gain }));
  }

  async requestLoad(data: LoadAudioPlayerParams): Promise<"loaded" | "empty" | "rejected"> {
    const mixer = this._host.catalog.getMixerName(data.channel);
    const mixerGain = this._host.catalog.getMixerGain(mixer);
    const sampleRate = this._sampleRate;
    const held = `${data.channel}/${data.key}`;
    const epoch = this._host.getEpoch();
    const outcome = (answer: unknown) =>
      answer === undefined ? "rejected" : answer === null ? "empty" : "loaded";
    if (data.synth && data.tones && sampleRate) {
      if (this._pageHolds.get(held) === epoch) {
        const answer = await this._host.emitSettled(
          LoadAudioPlayerMessage.type.request({ ...data, mixer, mixerGain, held: true }),
        );
        if (!answer) return outcome(answer);
        if (!answer.needsSamples) return "loaded";
        if (this._host.getEpoch() !== epoch) return "empty";
        this._pageHolds.delete(held);
      }
      const samples = new SynthBuffer(data.synth, data.tones, sampleRate).soundBuffer;
      const loaded = await this._host.emitSettled(
        LoadAudioPlayerMessage.type.request({ ...data, mixer, mixerGain, samples, sampleRate }),
        [samples.buffer],
      );
      if (loaded && this._host.getEpoch() === epoch) {
        this._pageHolds.set(held, epoch);
      }
      return outcome(loaded);
    }
    const loaded = await this._host.emitSettled(
      LoadAudioPlayerMessage.type.request({ ...data, mixer, mixerGain }),
    );
    return outcome(loaded);
  }

  async performLoadAudio(data: LoadAudioPlayerParams): Promise<boolean> {
    const epoch = this._host.getEpoch();
    const outcome = await this.requestLoad(data);
    this._loadOutcomes.set(data, outcome);
    if (outcome === "loaded") {
      this._limit.arrived(data);
    } else if (outcome === "rejected" && !this._host.superseded(epoch)) {
      this._limit.giveUp(data);
    }
    return outcome === "loaded";
  }

  async performLoadAllAudio(dataArray: LoadAudioPlayerParams[]): Promise<boolean> {
    await Promise.all(dataArray.map((d) => this._host.loadAudio(d)));
    return !dataArray.some((d) => this._loadOutcomes.get(d) === "rejected");
  }

  schedule(channel: string, sequence: AudioInstruction[], autoTrigger = false): number {
    const before = autoTrigger ? undefined : this._host.planner.savedChannelCopy(channel);
    const { audioToLoad, updates } = this.planChannel(channel, sequence);
    const id = this.scheduleTrigger(channel, audioToLoad, () => updates, autoTrigger);
    if (!autoTrigger) {
      this.notePlannedFrom(id, channel, before);
    }
    return id;
  }

  private startCarriedAudioLoads(carriedPlans: PlanResult[]): CarriedLoadTracker {
    const loads = new Map<string, { loaded: boolean; settled: boolean }>();
    const carriedAudio = new Map<string, LoadAudioPlayerParams>();
    for (const { audioToLoad } of carriedPlans) {
      for (const d of audioToLoad) {
        if (!carriedAudio.has(d.key)) carriedAudio.set(d.key, d);
      }
    }
    const loadCarried = (d: LoadAudioPlayerParams) => {
      const load = { loaded: false, settled: false };
      loads.set(d.key, load);
      if (!this._host.isSimulating()) {
        void this._host.loadAudio(d).then((loaded) => {
          if (loads.get(d.key) === load) {
            load.loaded = loaded !== false;
            load.settled = true;
          }
        });
      }
    };
    for (const d of carriedAudio.values()) loadCarried(d);
    let frozen: Set<string> | null = null;
    const freeze = () => {
      frozen ??= new Set(Array.from(loads).flatMap(([key, load]) => (load.loaded ? [key] : [])));
      return frozen;
    };
    const reloadCarried = () => {
      for (const d of carriedAudio.values()) {
        if (!frozen || frozen.has(d.key)) loadCarried(d);
      }
    };
    return {
      loads,
      freeze,
      reloadCarried,
      settled: () => Array.from(loads.values()).every((load) => load.settled),
      failed: () => Array.from(loads.values()).some((load) => load.settled && !load.loaded),
    };
  }

  private resolveCarriedUpdates(ctx: CarriedResolutionContext): AudioPlayerUpdate[] {
    this._carriedLoads.delete(ctx.getId());
    const { loads, freeze } = ctx.tracker;
    const kept = new Set(Array.from(freeze()).filter((key) => loads.get(key)?.loaded));
    if (kept.size === loads.size) {
      return [...ctx.carriedPlans.flatMap((p) => p.updates), ...ctx.updates];
    }
    const included = (d: LoadAudioPlayerParams) =>
      !loads.has(d.key) || kept.has(d.key) || ctx.ownStarts.has(d.key);
    const keptCarried = ctx.carried.filter(
      (_, i) =>
        ctx.carriedPlans[i]!.audioToLoad.size === 0 ||
        Array.from(ctx.carriedPlans[i]!.audioToLoad).some(included),
    );
    if (this._host.planner.channelPlanMarkIs(ctx.channel, ctx.planned)) {
      this._host.planner.restoreChannelPlanState(ctx.channel, ctx.before);
      const replanned = this.planChannel(ctx.channel, [...keptCarried, ...ctx.sequence], included);
      this._host.updateCheckpointState();
      return replanned.updates;
    }
    return [
      ...ctx.carriedPlans.flatMap((p) => (Array.from(p.audioToLoad).every(included) ? p.updates : [])),
      ...ctx.updates,
    ];
  }

  scheduleWithCarried(
    channel: string,
    carried: AudioInstruction[],
    sequence: AudioInstruction[],
  ): number {
    const before = this._host.planner.channelPlanState(channel);
    const carriedPlans = carried.map((event) => this.planChannel(channel, [event]));
    const { audioToLoad, updates } = this.planChannel(channel, sequence);
    const planned = this._host.planner.channelPlanMark(channel);
    const carriedStarts = new Set(carriedPlans.flatMap((p) => startedKeysOf(p.updates)));
    const ownStarts = new Set(startedKeysOf(updates));
    const ownAudioToLoad = new Set(
      Array.from(audioToLoad).filter((d) => !carriedStarts.has(d.key) || ownStarts.has(d.key)),
    );
    const tracker = this.startCarriedAudioLoads(carriedPlans);
    let id = 0;
    const updatesToSend = () =>
      this.resolveCarriedUpdates({
        getId: () => id,
        channel,
        carried,
        sequence,
        before,
        planned,
        carriedPlans,
        updates,
        ownStarts,
        tracker,
      });
    id = this.scheduleTrigger(channel, ownAudioToLoad, updatesToSend, false, tracker.reloadCarried);
    this.notePlannedFrom(id, channel, before.saved);
    this._carriedLoads.set(id, tracker);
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

  releaseTriggers(triggerIds: number[]): void {
    for (const id of triggerIds) {
      this._triggerLoads.delete(id);
      this._carriedLoads.delete(id);
    }
  }

  scheduleTrigger(
    channel: string,
    audioToLoad: Set<LoadAudioPlayerParams>,
    updatesToSend: () => AudioPlayerUpdate[],
    autoTrigger: boolean,
    reloadAlso?: () => void,
  ): number {
    const id = this._host.nextTriggerId();
    if (this._host.isSimulating()) return id;
    const fire = (time?: number) => {
      this._host.update(channel, updatesToSend(), time);
    };
    if (autoTrigger) {
      const epoch = this._host.getEpoch();
      void this._host.loadAllAudio(Array.from(audioToLoad)).then(() => {
        this._host.enableTrigger(id, fire);
        if (this._host.superseded(epoch)) {
          this._host.deleteTriggerReady(id);
        } else {
          this._host.trigger(id);
        }
      });
      return id;
    }
    const pending: TriggerLoad = {
      audio: Array.from(audioToLoad),
      loading: new Map(),
      reloadAlso,
      fire: (time) => {
        const { loading } = pending;
        const updates = updatesToSend().filter(
          ({ control, key }) => control !== "start" || !key || !loading.has(key),
        );
        this._host.update(channel, updates, time);
        this.startLoopsOnArrival(channel, loading);
      },
      page: this._host.getPage(),
    };
    this._triggerLoads.set(id, pending);
    this.loadTrigger(id, pending);
    return id;
  }

  private loadTrigger(id: number, pending: TriggerLoad): void {
    const page = this._host.getPage();
    pending.page = page;
    this._host.deleteTriggerReady(id);
    const loading = new Map<string, Promise<unknown>>();
    pending.loading = loading;
    const wanted = () =>
      this._triggerLoads.get(id) === pending &&
      pending.loading === loading &&
      pending.page === page &&
      this._host.getPage() === page;
    const enable = () => {
      if (wanted()) {
        this._host.enableTrigger(id, pending.fire);
      }
    };
    if (pending.audio.length === 0) {
      void this._host.loadAllAudio([]).then(enable);
      return;
    }
    const loads = pending.audio.map((d) => {
      const load = this.startLoad(d);
      loading.set(d.key, load.promise);
      void load.promise.then(() => loading.delete(d.key));
      return load;
    });
    this._limit.whenSettled(
      loads,
      this._host.getBeatTimeoutSeconds(),
      enable,
      this.waitListener(wanted),
    );
  }

  private startLoopsOnArrival(
    channel: string,
    loading: ReadonlyMap<string, Promise<unknown>>,
  ): void {
    const epoch = this._host.getEpoch();
    for (const [key, arrival] of [...loading]) {
      void arrival.then((answered) => {
        if (answered === false || this.muted()) return;
        const held = this._host.planner.loopsHeld(this._awaitingStart).get(channel);
        const sounding = this._audible.get(channel)?.get(key)?.looping;
        if (!this._host.superseded(epoch) && held?.has(key) && !sounding) {
          void this.restoreChannel(channel, new Set([key]));
        }
      });
    }
  }

  loadedOnPage(triggerId: number): boolean {
    const pending = this._triggerLoads.get(triggerId);
    return !pending || pending.page === this._host.getPage();
  }

  isReady(triggerId: number): boolean {
    const pending = this._triggerLoads.get(triggerId);
    if (pending && !this.loadedOnPage(triggerId)) {
      pending.reloadAlso?.();
      this.loadTrigger(triggerId, pending);
      return false;
    }
    return this._host.isBaseTriggerReady(triggerId);
  }

  trigger(triggerId: number, time?: number): void {
    if (!this._host.isBaseTriggerReady(triggerId) || !this.loadedOnPage(triggerId)) {
      return;
    }
    this._triggerLoads.delete(triggerId);
    this._host.fireBaseTrigger(triggerId, time);
  }

  triggerAll(triggerIds: number[], time?: number): void {
    if (triggerIds.every((id) => this._host.isBaseTriggerReady(id) && this.loadedOnPage(id))) {
      for (const id of triggerIds) {
        this._host.trigger(id, time);
      }
    }
  }
}
