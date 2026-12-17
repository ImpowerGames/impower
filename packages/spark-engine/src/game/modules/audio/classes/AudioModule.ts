import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import { Module } from "../../../core/classes/Module";
import type { AudioInstruction } from "../../../core/types/Instruction";
import type { SettledLoop, StoppedLoop } from "../../../core/types/RunHistory";
import { AudioAssetCatalog, type AudioCatalogPort } from "../catalog/AudioAssetCatalog";
import { AudioChannelPlanner, type AudioState } from "../plan/AudioChannelPlanner";
import {
  AudioPlaybackTransport,
  type AudibleLoop,
  type TriggerLoad,
} from "../transport/AudioPlaybackTransport";
import type { AudioBuiltins } from "../types/AudioBuiltins";
import type { AudioPlayerUpdate } from "../types/AudioPlayerUpdate";
import type { LoadAudioPlayerParams } from "../types/LoadAudioPlayerParams";
import type { Tone } from "../types/Tone";
import type { LoadAudioPlayerMessageMap } from "./messages/LoadAudioPlayerMessage";
import type { UpdateAudioPlayersMessageMap } from "./messages/UpdateAudioPlayersMessage";

export type { AudibleLoop, AudioState };

export interface AudioConfig {}

export type AudioMessageMap = LoadAudioPlayerMessageMap & UpdateAudioPlayersMessageMap;

export class AudioModule extends Module<AudioState, AudioMessageMap, AudioBuiltins> {
  protected _catalog: AudioAssetCatalog = new AudioAssetCatalog(() => this.context, {
    getData: (channel, asset, suffix) => this.getData(channel, asset, suffix),
    parseTones: (key) => this.parseTones(key),
  });

  private _catalogPort: AudioCatalogPort = {
    getMixerName: (channel) => this.getMixerName(channel),
    getMixerGain: (mixer) => this._catalog.getMixerGain(mixer),
    getCues: (syncedTo) => this.getCues(syncedTo),
    getAudioData: (channel, key) => this.getAudioData(channel, key),
    getAllAudioData: (channel, keys) => this.getAllAudioData(channel, keys),
  };

  protected _planner: AudioChannelPlanner = new AudioChannelPlanner({
    catalog: this._catalogPort,
    getContext: () => this.context,
    getState: () => this._state,
    setCurrentlyPlaying: (c, u, d) => this.setCurrentlyPlaying(c, u, d),
    plan: (c, seq, inc) => this.plan(c, seq, inc),
  });

  protected _transport: AudioPlaybackTransport = new AudioPlaybackTransport({
    catalog: this._catalogPort,
    planner: this._planner,
    isPreviewing: () => Boolean(this.context.system.previewing),
    isPreviewAudio: () => Boolean(this._game.previewAudio),
    isSimulating: () => Boolean(this.context.system.simulating),
    getEpoch: () => this._game.connection.epoch,
    getPage: () => this._game.connection.page,
    superseded: (epoch) => this.superseded(epoch),
    getBeatTimeoutSeconds: () => this._game.module?.assets?.config.beat_timeout ?? 0,
    setTimeout: (handler, timeoutMs) => this.context.system.setTimeout(handler, timeoutMs),
    clearTimeout: (handle) => this.context.system.clearTimeout?.(handle as number),
    emitSettled: (msg, transfer) => this.emitSettled(msg, transfer),
    update: (channel, updates, time) => this.update(channel, updates, time),
    configure: (mixer, gain) => this.configure(mixer, gain),
    loadAudio: (data) => this.loadAudio(data),
    loadAllAudio: (dataArray) => this.loadAllAudio(dataArray),
    setCurrentlyPlaying: (c, u, d) => this.setCurrentlyPlaying(c, u, d),
    plan: (c, seq, included) => this.plan(c, seq, included),
    updateCheckpointState: () => this._game.updateCheckpointState(this),
    nextTriggerId: () => this.nextTriggerId(),
    enableTrigger: (id, cb) => this.enableTrigger(id, cb),
    deleteTriggerReady: (id) => {
      this._triggerReady.delete(id);
    },
    isBaseTriggerReady: (id) => this.baseIsReady(id),
    fireBaseTrigger: (id, time) => this.baseTrigger(id, time),
    trigger: (id, time) => this.trigger(id, time),
  });

  protected get _channelsCurrentlyPlaying(): Map<string, Map<string, LoadAudioPlayerParams>> {
    return this._planner.channelsCurrentlyPlaying;
  }

  protected set _channelsCurrentlyPlaying(value: Map<string, Map<string, LoadAudioPlayerParams>>) {
    this._planner.channelsCurrentlyPlaying = value;
  }

  protected get _triggerLoads(): Map<number, TriggerLoad> {
    return this._transport.triggerLoads;
  }

  get outputLatency(): number {
    return this._transport.outputLatency;
  }

  override getStored(): string[] {
    return [];
  }

  override onReceiveNotification(msg: NotificationMessage): void {
    this._transport.onReceiveNotification(msg);
  }

  override onReset(): void {
    this._planner.onReset();
    this._transport.onReset();
  }

  override onReplay(): void {
    this._planner.onReplay();
  }

  override async onLoad(): Promise<void> {
    this._transport.onLoad();
    this._planner.onLoad(this._game.replaying);
  }

  override onReplayEnd(): void {
    this._planner.onReplayEnd();
  }

  override async onConnected(): Promise<void> {
    this._transport.onConnected();
  }

  override onRestore(): Promise<void> {
    return this._transport.onRestore(this.context.mixer);
  }

  override onDestroy(): void {
    this._transport.onDestroy();
  }

  forgetHeard(): void {
    this._transport.forgetHeard();
  }

  silence(): void {
    this._transport.silence();
  }

  settlePreview(): void {
    this._transport.settlePreview();
  }

  recordBeat(audio: Record<string, AudioInstruction[]> | undefined): void {
    this._planner.recordBeat(audio);
  }

  whenBeatAudioLoaded(
    audio: Record<string, AudioInstruction[]> | undefined,
    playing: boolean,
    timeoutSeconds: number,
    wanted: () => boolean,
  ): Promise<void> | undefined {
    return this._transport.whenBeatAudioLoaded(audio, playing, timeoutSeconds, wanted);
  }

  awaitStart(triggerIds: number[]): void {
    this._transport.awaitStart(triggerIds);
  }

  endTurn(triggerIds: number[]): void {
    this._transport.endTurn(triggerIds);
  }

  loopsHeld(): Map<string, Map<string, number | undefined>> {
    return this._planner.loopsHeld(this._transport.awaitingStart);
  }

  loopsPlaying(): Map<string, Map<string, AudibleLoop>> {
    return this._transport.loopsPlaying();
  }

  settleLoops(
    before: ReadonlyMap<string, ReadonlyMap<string, AudibleLoop>>,
  ): { loops: SettledLoop[]; stoppedLoops: StoppedLoop[] } {
    return this._transport.settleLoops(before);
  }

  restartPending(): void {
    this._transport.restartPending();
  }

  resolveLoadParams(channel: string, names: string[]): LoadAudioPlayerParams[] {
    return this.getAllAudioData(channel, names);
  }

  schedule(channel: string, sequence: AudioInstruction[], autoTrigger = false): number {
    return this._transport.schedule(channel, sequence, autoTrigger);
  }

  scheduleWithCarried(
    channel: string,
    carried: AudioInstruction[],
    sequence: AudioInstruction[],
  ): number {
    return this._transport.scheduleWithCarried(channel, carried, sequence);
  }

  carriedLoadsSettled(triggerId: number): boolean {
    return this._transport.carriedLoadsSettled(triggerId);
  }

  carriedLoadFailed(triggerId: number): boolean {
    return this._transport.carriedLoadFailed(triggerId);
  }

  endCarriedWait(triggerIds: number[]): void {
    this._transport.endCarriedWait(triggerIds);
  }

  override releaseTriggers(triggerIds: number[]): void {
    this._transport.releaseTriggers(triggerIds);
    super.releaseTriggers(triggerIds);
  }

  override isReady(triggerId: number): boolean {
    return this._transport.isReady(triggerId);
  }

  override trigger(triggerId: number, time?: number): void {
    this._transport.trigger(triggerId, time);
  }

  override triggerAll(triggerIds: number[], time?: number): void {
    this._transport.triggerAll(triggerIds, time);
  }

  stopChannel(channel: string, after?: number, over?: number, now?: boolean): number {
    return this.schedule(channel, [{ control: "stop", after, over, now }], true);
  }

  fadeChannel(channel: string, to: number, after?: number, over?: number, now?: boolean): number {
    return this.schedule(channel, [{ control: "fade", to, after, over, now }], true);
  }

  protected update(channel: string, updates: AudioPlayerUpdate[], time?: number): void {
    this._transport.sendUpdate(channel, updates, time);
  }

  protected configure(mixer: string, gain: number): void {
    this._transport.configure(mixer, gain);
  }

  protected loadAudio(data: LoadAudioPlayerParams): Promise<boolean> {
    return this._transport.performLoadAudio(data);
  }

  protected loadAllAudio(dataArray: LoadAudioPlayerParams[]): Promise<boolean | void> {
    return this._transport.performLoadAllAudio(dataArray);
  }

  protected getMixerName(channel: string | undefined): string {
    return this._catalog.getMixerName(channel);
  }

  protected getCues(syncedTo: string): number[] | undefined {
    return this._catalog.getCues(syncedTo);
  }

  protected getData(channel: string, asset: unknown, suffix: string): LoadAudioPlayerParams | null {
    return this._catalog.getData(channel, asset, suffix);
  }

  protected getAudioData(channel: string, key: string): LoadAudioPlayerParams[] {
    return this._catalog.getAudioData(channel, key);
  }

  protected getAllAudioData(channel: string, keys: string[]): LoadAudioPlayerParams[] {
    return keys.flatMap((n) => this.getAudioData(channel, n));
  }

  protected parseTones(key: string): Tone[] {
    return this._catalog.parseTones(key);
  }

  protected setCurrentlyPlaying(
    channel: string,
    update: AudioPlayerUpdate,
    data?: LoadAudioPlayerParams,
  ): void {
    this._planner.setCurrentlyPlaying(channel, update, data);
  }

  protected plan(
    channel: string,
    sequence: AudioInstruction[],
    included?: (d: LoadAudioPlayerParams) => boolean,
  ): { audioToLoad: Set<LoadAudioPlayerParams>; updates: AudioPlayerUpdate[] } {
    return this._planner.plan(channel, sequence, included);
  }

  private baseIsReady(triggerId: number): boolean {
    return super.isReady(triggerId);
  }

  private baseTrigger(triggerId: number, time?: number): void {
    super.trigger(triggerId, time);
  }
}
