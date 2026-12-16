import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import AudioMixer from "../../../../spark-dom/src/classes/AudioMixer";
import AudioPlayer from "../../../../spark-dom/src/classes/AudioPlayer";
import AudioProbe from "./AudioProbe";
import { ConfigureAssetsMessage } from "../../../../spark-engine/src/game/modules/assets/classes/messages/ConfigureAssetsMessage";
import { SynthBuffer } from "../../../../spark-engine/src/game/modules/audio/classes/helpers/SynthBuffer";
import { AudioReleasedMessage } from "../../../../spark-engine/src/game/modules/audio/classes/messages/AudioReleasedMessage";
import { AudioSampleRateMessage } from "../../../../spark-engine/src/game/modules/audio/classes/messages/AudioSampleRateMessage";
import { ConfigureAudioMixerMessage } from "../../../../spark-engine/src/game/modules/audio/classes/messages/ConfigureAudioMixerMessage";
import { LoadAudioPlayerMessage } from "../../../../spark-engine/src/game/modules/audio/classes/messages/LoadAudioPlayerMessage";
import { UpdateAudioPlayersMessage } from "../../../../spark-engine/src/game/modules/audio/classes/messages/UpdateAudioPlayersMessage";
import type { AudioPlayerUpdate } from "../../../../spark-engine/src/game/modules/audio/types/AudioPlayerUpdate";
import type { ConfigureAudioMixerParams } from "../../../../spark-engine/src/game/modules/audio/types/ConfigureAudioMixerParams";
import type { LoadAudioPlayerParams } from "../../../../spark-engine/src/game/modules/audio/types/LoadAudioPlayerParams";
import type { Midi } from "../../../../spark-engine/src/game/modules/audio/types/Midi";
import type { ToneSequence } from "../../../../spark-engine/src/game/modules/audio/types/ToneSequence";
import type { UpdateAudioPlayersParams } from "../../../../spark-engine/src/game/modules/audio/types/UpdateAudioPlayersParams";
import { convertMidiToToneSequences } from "../../../../spark-engine/src/game/modules/audio/utils/convertMidiToToneSequences";
import { parseMidi } from "../../../../spark-engine/src/game/modules/audio/utils/parseMidi";
import { Manager } from "../Manager";
import { markAudioStarted } from "../utils/AudioStartMarks";
import { decodeAudioBytes } from "../utils/decodeAudioBytes";

export interface LiveClip {
  startedAt: number;
  ended: Promise<unknown>;
}

export default class AudioManager extends Manager {
  protected _unsafeAudioContext?: AudioContext;
  protected get unsafeAudioContext() {
    if (!this._unsafeAudioContext) {
      this._unsafeAudioContext = new AudioContext();
    }
    return this._unsafeAudioContext!;
  }

  protected _synthKeys = new Set<string>();

  protected _audioMixers = new Map<string, AudioMixer>();

  protected _audioChannels = new Map<string, Map<string, AudioPlayer>>();

  protected _audioProbe = new AudioProbe((): [string, AudioMixer][] => [
    ...this._audioMixers.entries(),
    ...(this._output ? [["$output", this._output] as [string, AudioMixer]] : []),
  ]);
  get audioProbe() {
    return this._audioProbe;
  }

  override async onInit(): Promise<void> {
    this.exposeAudioProbe();
    this.reportSampleRate();
  }

  protected reportSampleRate() {
    const sampleRate =
      this.app.audioContext?.sampleRate ?? this.app.audioClock?.sampleRate;
    if (sampleRate) {
      this.app.emit(AudioSampleRateMessage.type.notification({ sampleRate }));
    }
  }

  protected _exposedProbe?: () => unknown;

  protected exposeAudioProbe(): void {
    if (typeof window === "undefined") {
      return;
    }
    this._exposedProbe = () => {
      if (!this._audioProbe.running) {
        this._audioProbe.start();
      }
      return {
        audioContext: this.app.audioContext ? this.app.audioContext.state : null,
        mixers: this._audioProbe.sample(),
      };
    };
    (window as any).__audioProbe = this._exposedProbe;
  }

  override onDispose() {
    this._audioProbe.stop();
    if (
      typeof window !== "undefined" &&
      (window as any).__audioProbe === this._exposedProbe
    ) {
      delete (window as any).__audioProbe;
    }
    this._audioMixers.clear();
    this._output = undefined;
    this._mixerGains.clear();
    this._waitingMovies.clear();
    this._heldMovies.clear();
    this._pendingPlayers.clear();
    this._synthKeys.clear();
    for (const c of this._audioChannels.values()) {
      for (const p of c.values()) {
        p.dispose();
      }
    }
    this._audioChannels.clear();
  }

  protected async loadAudioBuffer(
    params: LoadAudioPlayerParams,
  ): Promise<AudioBuffer> {
    const audioContext = this.app.audioContext || this.unsafeAudioContext;
    if (params.src) {
      const response = await fetch(params.src);
      return decodeAudioBytes(audioContext, await response.arrayBuffer());
    }
    if (params.samples && params.sampleRate) {
      const audioBuffer = audioContext.createBuffer(
        1,
        Math.max(1, params.samples.length),
        params.sampleRate,
      );
      audioBuffer.copyToChannel(params.samples, 0);
      return audioBuffer;
    }
    if (params.synth && params.tones) {
      const synthBuffer = new SynthBuffer(
        params.synth,
        params.tones,
        audioContext.sampleRate,
      );
      const audioBuffer = audioContext.createBuffer(
        1,
        synthBuffer.soundBuffer.length,
        audioContext.sampleRate,
      );
      audioBuffer.copyToChannel(
        synthBuffer.soundBuffer as Float32Array<ArrayBuffer>,
        0,
      );
      return audioBuffer;
    }
    return audioContext.createBuffer(1, 1, audioContext.sampleRate);
  }

  decodeAudioBuffer(params: LoadAudioPlayerParams): Promise<AudioBuffer> {
    return this.loadAudioBuffer(params);
  }

  playingKeys(): string[] {
    const keys: string[] = [];
    for (const channel of this._audioChannels.values()) {
      for (const [key, player] of channel) {
        if (player.playing) {
          keys.push(key);
        }
      }
    }
    return keys;
  }

  liveClips(channel: string): LiveClip[] {
    const context = this.app.audioContext;
    const players = this._audioChannels.get(channel);
    if (!context || context.state !== "running" || !players) {
      return [];
    }
    const now = context.currentTime;
    return [...players.values()].flatMap((player) =>
      player.instances
        .filter((instance) => instance.stoppedAt == null || instance.stoppedAt > now)
        .map(({ startedAt, ended }) => ({ startedAt, ended })),
    );
  }

  protected _clipStartListeners = new Map<string, Set<(clip: LiveClip) => void>>();

  onClipStart(channel: string, listener: (clip: LiveClip) => void): () => void {
    let listeners = this._clipStartListeners.get(channel);
    if (!listeners) {
      listeners = new Set();
      this._clipStartListeners.set(channel, listeners);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  protected clipStarted(
    channel: string | undefined,
    instance: AudioPlayer["instances"][number],
  ) {
    const context = this.app.audioContext;
    const listeners = channel ? this._clipStartListeners.get(channel) : undefined;
    if (!context || context.state !== "running" || !listeners?.size) {
      return;
    }
    const clip = { startedAt: instance.startedAt, ended: instance.ended };
    for (const listener of [...listeners]) {
      listener(clip);
    }
  }

  protected async getAudioBuffer(
    params: LoadAudioPlayerParams,
  ): Promise<AudioBuffer> {
    if (params.synth && params.tones) {
      return this.loadAudioBuffer(params);
    }
    const cache = this.app.assets?.cache;
    if (!cache || !params.src) {
      return this.loadAudioBuffer(params);
    }
    const resident = cache.getAudio(params.key, params.src);
    if (resident) {
      return resident;
    }
    const pin = `play:${params.key}`;
    const overdue =
      this._beatTimeout > 0
        ? setTimeout(() => cache.giveUp(pin), this._beatTimeout * 1000)
        : undefined;
    await cache.request([{ kind: "audio", params }], 0, pin);
    clearTimeout(overdue);
    await cache.whenLoaded(params.key);
    cache.release([pin], false);
    return (
      cache.getAudio(params.key, params.src) ?? this.loadAudioBuffer(params)
    );
  }

  protected _beatTimeout = 0;

  protected _mixerGains = new Map<string, number>();

  protected _output?: AudioMixer;

  protected _outputOpen = !this.app.previewing;

  protected _playsAudio = false;
  private _newSourcesHeld = false;

  setPlaysAudio(plays: boolean): void {
    this._playsAudio = plays;
  }

  setOutputOpen(open: boolean): void {
    const context = this.app.audioContext;
    if (open && !this._outputOpen && this.app.previewing && context) {
      const now = context.currentTime;
      for (const channel of this._audioChannels.values()) {
        for (const player of channel.values()) {
          player.finishDueStops(now);
        }
      }
    }
    this._outputOpen = open;
    if (this._output) {
      this._output.gain = open ? 1 : 0;
    }
  }

  setNewSourcesHeld(held: boolean): void {
    if (held === this._newSourcesHeld) return;
    this._newSourcesHeld = held;
    for (const channel of this._audioChannels.values()) {
      for (const player of channel.values()) {
        player.setNewSourcesHeld(held);
      }
    }
    if (!held) {
      this._heldMovies.clear();
      this.routeWaitingMovies();
    }
  }

  protected getOutput(audioContext: AudioContext): AudioMixer {
    if (!this._output) {
      this._output = new AudioMixer(audioContext);
      this._output.gain = this._outputOpen ? 1 : 0;
    }
    return this._output;
  }

  protected getAudioMixer(
    mixer: string,
    gain?: number,
  ): AudioMixer | undefined {
    const existingAudioMixer = this._audioMixers.get(mixer);
    if (existingAudioMixer) {
      return existingAudioMixer;
    }
    if (this.app.audioContext) {
      const destination =
        mixer === "main"
          ? this.getOutput(this.app.audioContext).volumeNode
          : this.getAudioMixer("main")?.volumeNode;
      const audioMixer = new AudioMixer(this.app.audioContext, destination);
      const initialGain = this._mixerGains.get(mixer) ?? gain;
      if (initialGain != null) {
        audioMixer.gain = initialGain;
      }
      this._audioMixers.set(mixer, audioMixer);
      this._audioProbe.start();
      return audioMixer;
    }
    return undefined;
  }

  protected getAudioChannel(channel: string): Map<string, AudioPlayer> {
    const existingAudioChannel = this._audioChannels.get(channel);
    if (existingAudioChannel) {
      return existingAudioChannel;
    }
    const audioChannel = new Map();
    this._audioChannels.set(channel, audioChannel);
    return audioChannel;
  }

  protected pruneWhenDone(channel: string, key: string, player: AudioPlayer) {
    if (!this._synthKeys.has(key)) {
      return;
    }
    const instance = player.instances[player.instances.length - 1];
    if (!instance) {
      return;
    }
    instance.ended.then(() => {
      if (player.playing) {
        return;
      }
      const audioChannel = this._audioChannels.get(channel);
      if (audioChannel?.get(key) === player) {
        audioChannel.delete(key);
        this._synthKeys.delete(key);
        player.dispose();
        this.app.emit(AudioReleasedMessage.type.notification({ channel, key }));
      }
    });
  }

  protected holds(params: LoadAudioPlayerParams): boolean {
    return (
      this.getAudioChannel(params.channel).has(params.key) ||
      this._pendingPlayers.has(`${params.channel}/${params.key}`)
    );
  }

  protected async getAudioPlayer(
    params: LoadAudioPlayerParams,
  ): Promise<AudioPlayer | undefined> {
    const audioChannel = this.getAudioChannel(params.channel);
    if (audioChannel.get(params.key)) {
      return audioChannel.get(params.key)!;
    }
    if (
      params.synth &&
      this._pendingPlayers.has(`${params.channel}/${params.key}`)
    ) {
      return undefined;
    }
    const audioBuffer = await this.getAudioBuffer(params);
    if (audioChannel.get(params.key)) {
      return audioChannel.get(params.key)!;
    }
    if (!audioBuffer) {
      return undefined;
    }
    if (!this.app.audioContext) {
      this._pendingPlayers.set(`${params.channel}/${params.key}`, {
        params,
        audioBuffer,
      });
      return undefined;
    }
    return this.createAudioPlayer(params, audioBuffer, this.app.audioContext);
  }

  protected _pendingPlayers = new Map<
    string,
    { params: LoadAudioPlayerParams; audioBuffer: AudioBuffer }
  >();

  protected createAudioPlayer(
    params: LoadAudioPlayerParams,
    audioBuffer: AudioBuffer,
    audioContext: AudioContext,
  ): AudioPlayer {
    const audioChannel = this.getAudioChannel(params.channel);
    const existing = audioChannel.get(params.key);
    if (existing) {
      return existing;
    }
    const mixerName = params.mixer || params.channel;
    const audioMixer = this.getAudioMixer(mixerName, params.mixerGain ?? 1);
    const audioPlayer = new AudioPlayer(audioBuffer, audioContext, {
      volume: params.volume,
      cues: params.cues,
      loop: params.loop,
      loopStart: params.loopStart,
      loopEnd: params.loopEnd,
      destination: audioMixer?.volumeNode,
    });
    audioPlayer.setNewSourcesHeld(this._newSourcesHeld);
    audioChannel.set(params.key, audioPlayer);
    if (params.synth && params.tones) {
      this._synthKeys.add(params.key);
    }
    return audioPlayer;
  }

  protected async updateAudioPlayer(
    audioPlayer: AudioPlayer,
    update: AudioPlayerUpdate,
    startTime: number,
    currentTime: number,
    channel?: string,
    key?: string,
  ) {
    const updateTime = startTime + (update.after ?? 0);
    const lateness = Math.max(0, currentTime - updateTime);
    const due = updateTime + lateness;
    const when = update.now ? due : audioPlayer.getNextCueTime(due);
    const over = update.over;
    const gain = update.to;
    const playsWhenDue = when - due < 1e-6;
    const at =
      lateness > 0 && playsWhenDue ? (update.at ?? 0) + lateness : update.at;
    if (update.loop != null) {
      audioPlayer.loop = update.loop;
    }
    if (update.control === "start") {
      if (this.app.previewing && !this._playsAudio) {
        return;
      }
      const instance = audioPlayer.start(when, over, gain, at);
      if (this._playersPaused && this.app.previewing) {
        audioPlayer.pause(currentTime);
      } else if (channel && key && !this._synthKeys.has(key)) {
        markAudioStarted(
          `${channel}:${key}`,
          (instance.startedAt - currentTime) * 1000,
        );
      }
      this.clipStarted(channel, instance);
      if (channel && key) {
        this.pruneWhenDone(channel, key, audioPlayer);
      }
    }
    if (update.control === "stop") {
      audioPlayer.stop(when, over);
    }
    if (update.control === "fade") {
      audioPlayer.fade(when, over, gain);
    }
  }

  protected _waitingMovies = new Map<
    HTMLMediaElement,
    { mixer: string; mixerGain: number }
  >();
  private _heldMovies = new Set<HTMLMediaElement>();
  private _confirmedMovies = new WeakSet<HTMLMediaElement>();
  private _retiredMovies = new WeakSet<HTMLMediaElement>();

  confirmPreviewMovie(video: HTMLMediaElement) {
    this._confirmedMovies.add(video);
    this._heldMovies.delete(video);
  }

  discardHeldMovies() {
    for (const video of this._heldMovies) {
      this._waitingMovies.delete(video);
      this._retiredMovies.add(video);
    }
    this._heldMovies.clear();
  }

  connectMovie(video: HTMLMediaElement, mixer: string, mixerGain: number) {
    if (this.routeMovie(video, mixer, mixerGain)) {
      if ((video as any).__sdUnrouted) {
        delete (video as any).__sdUnrouted;
        video.muted = false;
      }
    } else if (this.app.previewing && !video.muted) {
      (video as any).__sdUnrouted = true;
      video.muted = true;
    }
  }

  protected routeMovie(
    video: HTMLMediaElement,
    mixer: string,
    mixerGain: number,
  ): boolean {
    if (this._retiredMovies.has(video)) return false;
    if (this._newSourcesHeld && !this._confirmedMovies.has(video) && !(video as any).__sdAudioTarget &&
        (!this._waitingMovies.has(video) || this._heldMovies.has(video))) {
      this._heldMovies.add(video);
      this._waitingMovies.set(video, { mixer, mixerGain });
      return false;
    }
    const audioContext = this.app.audioContext;
    if (!audioContext) {
      this._waitingMovies.set(video, { mixer, mixerGain });
      return false;
    }
    this._waitingMovies.delete(video);
    const audioMixer = this.getAudioMixer(mixer, mixerGain);
    if (!audioMixer) {
      return false;
    }
    let source = (video as any).__sdAudioSource as
      | MediaElementAudioSourceNode
      | undefined;
    if (source && source.context !== audioContext) {
      return false;
    }
    if (!source) {
      source = audioContext.createMediaElementSource(video);
      (video as any).__sdAudioSource = source;
    }
    if ((video as any).__sdAudioTarget !== audioMixer.volumeNode) {
      source.disconnect();
      source.connect(audioMixer.volumeNode);
      (video as any).__sdAudioTarget = audioMixer.volumeNode;
    }
    return true;
  }

  disconnectMovie(video: HTMLMediaElement) {
    this._waitingMovies.delete(video);
    this._heldMovies.delete(video);
    this._confirmedMovies.delete(video);
    this._retiredMovies.delete(video);
    delete (video as any).__sdUnrouted;
    ((video as any).__sdAudioSource as AudioNode | undefined)?.disconnect();
    delete (video as any).__sdAudioTarget;
  }

  onAudioContextRunning() {
    this.reportSampleRate();
    const audioContext = this.app.audioContext;
    if (audioContext) {
      const pending = [...this._pendingPlayers.values()];
      this._pendingPlayers.clear();
      for (const { params, audioBuffer } of pending) {
        this.createAudioPlayer(params, audioBuffer, audioContext);
      }
      for (const [mixer, gain] of this._mixerGains) {
        this.getAudioMixer(mixer, gain);
      }
    }
    this.routeWaitingMovies();
  }

  private routeWaitingMovies() {
    for (const [video, { mixer, mixerGain }] of this._waitingMovies) {
      if (video.isConnected) {
        this.connectMovie(video, mixer, mixerGain);
      } else {
        this._waitingMovies.delete(video);
        this._heldMovies.delete(video);
      }
    }
  }

  protected async onConfigureAudioMixer(params: ConfigureAudioMixerParams) {
    this._mixerGains.set(params.mixer, params.gain);
    const mixer = this.getAudioMixer(params.mixer, params.gain);
    if (mixer) {
      mixer.gain = params.gain;
    }
  }

  protected async onLoadAudioPlayer(params: LoadAudioPlayerParams) {
    return this.getAudioPlayer(params);
  }

  protected async onUpdateAudioPlayers(params: UpdateAudioPlayersParams) {
    if (this.app.audioContext) {
      let currentTime = this.app.audioContext.currentTime;
      let startTime =
        (params.time != null
          ? this.app.audioClock.toContextTime(params.time)
          : undefined) ?? currentTime;
      const audioChannel = this.getAudioChannel(params.channel);
      let queueCreatedAt: number | undefined = undefined;
      for (const update of params.updates) {
        if (update.key) {
          const audioPlayer = audioChannel.get(update.key);
          if (audioPlayer) {
            this.updateAudioPlayer(
              audioPlayer,
              update,
              startTime,
              currentTime,
              params.channel,
              update.key,
            );
          }
        } else {
          for (const [key, audioPlayer] of audioChannel) {
            this.updateAudioPlayer(
              audioPlayer,
              update,
              startTime,
              currentTime,
              params.channel,
              key,
            );
          }
          if (update.control === "await") {
            if (queueCreatedAt === undefined) {
              queueCreatedAt = currentTime;
            }
            const instances = Array.from(
              audioChannel.values().flatMap((p) => p.instances),
            );
            if (instances.length > 0) {
              for (const instance of instances) {
                instance.queueCreatedAt = queueCreatedAt;
              }
              await Promise.all(instances.map((instance) => instance.ended));
              if (
                instances.some(
                  (instance) =>
                    instance.queueCreatedAt == null ||
                    instance.queueCreatedAt !== queueCreatedAt,
                )
              ) {
                break;
              }
              currentTime = this.app.audioContext.currentTime;
              startTime = currentTime;
            }
          }
        }
      }
    }
  }

  override onPause(): void {
    this.pausePlayers();
  }

  override onUnpause(): void {
    this.unpausePlayers();
  }

  protected _playersPaused = false;

  pausePlayers(): void {
    this._playersPaused = true;
    if (this.app.audioContext) {
      const scheduledTime = this.app.audioContext.currentTime;
      for (const c of this._audioChannels.values()) {
        for (const p of c.values()) {
          p.pause(scheduledTime);
        }
      }
    }
  }

  unpausePlayers(): void {
    this._playersPaused = false;
    if (this.app.audioContext) {
      const scheduledTime = this.app.audioContext.currentTime;
      for (const c of this._audioChannels.values()) {
        for (const p of c.values()) {
          p.unpause(scheduledTime);
        }
      }
    }
  }

  loadAudioPlayer(
    params: LoadAudioPlayerParams,
  ): Promise<AudioPlayer | undefined> {
    return this.onLoadAudioPlayer(params);
  }

  updateAudioPlayers(params: UpdateAudioPlayersParams): Promise<void> {
    return this.onUpdateAudioPlayers(params);
  }

  parseMidi(arrayBuffer: ArrayBuffer): Midi {
    return parseMidi(arrayBuffer);
  }

  convertMidiToToneSequences(midi: Midi): ToneSequence[] {
    return convertMidiToToneSequences(
      midi,
      (this.app.audioContext || this.unsafeAudioContext)?.sampleRate,
    );
  }

  override onReceiveNotification(msg: NotificationMessage): void {
    if (ConfigureAssetsMessage.type.isNotification(msg)) {
      this._beatTimeout = msg.params.beatTimeout;
    }
  }

  override async onReceiveRequest(msg: RequestMessage) {
    if (ConfigureAudioMixerMessage.type.isRequest(msg)) {
      await this.onConfigureAudioMixer(msg.params);
      return ConfigureAudioMixerMessage.type.result(msg.params);
    }
    if (LoadAudioPlayerMessage.type.isRequest(msg)) {
      const { samples, ...loaded } = msg.params;
      if (msg.params.held && !this.holds(msg.params)) {
        return LoadAudioPlayerMessage.type.result({
          ...loaded,
          needsSamples: true,
        });
      }
      await this.onLoadAudioPlayer(msg.params);
      return LoadAudioPlayerMessage.type.result(loaded);
    }
    if (UpdateAudioPlayersMessage.type.isRequest(msg)) {
      await this.onUpdateAudioPlayers(msg.params);
      return UpdateAudioPlayersMessage.type.result(msg.params);
    }
    return undefined;
  }
}
