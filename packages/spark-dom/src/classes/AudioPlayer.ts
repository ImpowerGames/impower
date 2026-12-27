const DEFAULT_FADE_DURATION = 0.016;

type AudioListener = (
  this: AudioBufferSourceNode,
  ev: AudioScheduledSourceNodeEventMap[keyof AudioScheduledSourceNodeEventMap],
) => any;

interface AudioInstance {
  sourceNode: AudioBufferSourceNode;
  gainNode: GainNode;
  startedAt: number;
  offset?: number;
  duration?: number;
  fadeIn?: { gain: number; duration: number };
  pausedAt?: number;
  stoppedAt?: number;
  disposedAt?: number;
  queueCreatedAt?: number;
  willDisconnect?: boolean;
  outputHeld?: boolean;
  scheduled?: Map<number, number>;
  ended: Promise<AudioInstance>;
  onEnded: (value: AudioInstance | PromiseLike<AudioInstance>) => void;
}

export default class AudioPlayer {
  protected _audioBuffer: AudioBuffer;
  public get audioBuffer() {
    return this._audioBuffer;
  }

  protected _audioContext: AudioContext;
  public get context() {
    return this._audioContext;
  }

  protected _volumeNode: GainNode;
  public get volumeNode() {
    return this._volumeNode;
  }

  protected _instances: AudioInstance[] = [];
  private _newSourcesHeld = false;
  public get instances() {
    return this._instances;
  }

  public get playing() {
    return this._instances.length > 0;
  }

  protected _pitchBend = 0;
  public get pitchBend() {
    return this._pitchBend;
  }
  public set pitchBend(value) {
    this._pitchBend = value;
    this._instances.forEach((instance) => {
      instance.sourceNode.detune.value = (value ?? 0) * 100;
    });
  }

  public get duration(): number {
    return this._audioBuffer?.duration ?? 0;
  }

  protected _destination?: GainNode | AudioInstance | AudioParam;

  protected _loop = false;
  public get loop() {
    return this._loop;
  }
  public set loop(value) {
    this._loop = value;
    this._instances.forEach((instance) => {
      instance.sourceNode.loop = value;
    });
  }

  protected _loopStart = 0;
  public get loopStart() {
    return this._loopStart;
  }
  public set loopStart(value) {
    this._loopStart = value;
    this._instances.forEach((instance) => {
      instance.sourceNode.loopStart = value;
    });
  }

  protected _loopEnd = 0;
  public get loopEnd() {
    return this._loopEnd;
  }
  public set loopEnd(value) {
    this._loopEnd = value;
    this._instances.forEach((instance) => {
      instance.sourceNode.loopEnd = value;
    });
  }

  protected _gain = 1;
  public get gain() {
    return this._gain;
  }

  protected _cues: number[] = [];
  public get cues() {
    return this._cues;
  }

  protected _events: Record<
    keyof AudioScheduledSourceNodeEventMap,
    Map<AudioListener, boolean | AddEventListenerOptions | undefined>
  > = {
    ended: new Map(),
  };

  constructor(
    audioBuffer: AudioBuffer,
    audioContext: AudioContext,
    options?: {
      destination?: GainNode | AudioInstance | AudioParam;
      cues?: number[];
      loop?: boolean;
      loopStart?: number;
      loopEnd?: number;
      volume?: number;
    },
  ) {
    this._audioBuffer = audioBuffer;
    this._audioContext = audioContext;
    this._destination = options?.destination;
    this._cues = options?.cues ?? this._cues;
    this._loop = options?.loop ?? this._loop;
    this._loopStart = options?.loopStart ?? this._loopStart;
    this._loopEnd = options?.loopEnd ?? this._loopEnd;
    const volume = options?.volume ?? 1;
    this._volumeNode = this._audioContext.createGain();
    this._volumeNode.gain.value = volume;
    const destination = this._destination ?? this._audioContext.destination;
    this._volumeNode.connect(destination as unknown as AudioParam);
  }

  addEventListener<K extends keyof AudioScheduledSourceNodeEventMap>(
    type: K,
    listener: AudioListener,
    options?: boolean | AddEventListenerOptions,
  ): void {
    this._events[type] ??= new Map();
    this._events[type].set(listener, options);
  }

  removeEventListener<K extends keyof AudioScheduledSourceNodeEventMap>(
    type: K,
    listener: AudioListener,
    options?: boolean | EventListenerOptions,
  ): void {
    this._events[type] ??= new Map();
    this._events[type].delete(listener);
    this._instances.forEach((instance) => {
      instance.sourceNode.removeEventListener("ended", listener, options);
    });
  }

  secondsToApproximateTimeConstant(sec: number = 0) {
    return sec / 5;
  }

  dispose() {
    [...this._instances].forEach((instance) => this._dispose(instance));
  }

  setNewSourcesHeld(held: boolean) {
    if (held === this._newSourcesHeld) return;
    this._newSourcesHeld = held;
    if (held) return;
    const now = this._audioContext.currentTime;
    for (const instance of [...this._instances]) {
      if (!instance.outputHeld) continue;
      if (!this.finishDueStop(instance, now)) {
        instance.gainNode.connect(this._volumeNode);
        instance.outputHeld = false;
      }
    }
  }

  protected _dispose(instance: AudioInstance) {
    instance.disposedAt = this._audioContext.currentTime;
    instance.queueCreatedAt = undefined;
    this._disconnect(instance);
  }

  protected _disconnect(instance: AudioInstance) {
    const nodeIndex = this._instances.indexOf(instance);
    if (nodeIndex >= 0) {
      this._instances.splice(nodeIndex, 1);
    }
    instance.sourceNode.stop(0);
    instance.sourceNode.disconnect();
    instance.onEnded(instance);
  }

  protected _play(
    when: number = 0,
    gain?: number,
    offset?: number,
    duration?: number,
  ): AudioInstance {
    const gainNode = this._audioContext.createGain();
    if (gain != null) {
      gainNode.gain.value = gain;
    }
    const instance = {
      gainNode: gainNode,
      startedAt: when,
      offset,
      duration,
      outputHeld: this._newSourcesHeld,
    } as AudioInstance;
    instance.ended = new Promise<AudioInstance>((resolve) => {
      instance.onEnded = resolve;
    });
    if (!instance.outputHeld) gainNode.connect(this._volumeNode);
    instance.sourceNode = this._startSource(instance);
    this._instances.push(instance);
    return instance;
  }

  protected _startSource(instance: AudioInstance): AudioBufferSourceNode {
    const sourceNode = this._audioContext.createBufferSource();
    sourceNode.detune.value = this._pitchBend * 100;
    sourceNode.loop = this._loop;
    sourceNode.buffer = this._audioBuffer;
    sourceNode.addEventListener(
      "ended",
      () => {
        if (instance.sourceNode === sourceNode) {
          this._disconnect(instance);
        }
      },
      { once: true },
    );
    this._events.ended.forEach((options, listener) => {
      sourceNode.addEventListener("ended", listener, options);
    });
    sourceNode.connect(instance.gainNode);
    sourceNode.start(instance.startedAt, instance.offset, instance.duration);
    return sourceNode;
  }

  protected _startLater(instance: AudioInstance, delay: number): void {
    const { sourceNode, gainNode, startedAt, fadeIn, willDisconnect } = instance;
    this._events.ended.forEach((options, listener) => {
      sourceNode.removeEventListener("ended", listener, options);
    });
    instance.startedAt = startedAt + delay;
    instance.sourceNode = this._startSource(instance);
    sourceNode.stop(0);
    sourceNode.disconnect();
    if (fadeIn && !willDisconnect) {
      gainNode.gain.cancelScheduledValues(startedAt);
      gainNode.gain.setValueAtTime(0, instance.startedAt);
      gainNode.gain.setTargetAtTime(
        fadeIn.gain,
        instance.startedAt,
        this.secondsToApproximateTimeConstant(fadeIn.duration),
      );
    }
  }

  protected _fade(
    instance: AudioInstance,
    when: number,
    value: number,
    fadeDuration: number = 0,
    cancelsDisconnect = true,
    disconnectWhenDone = false,
  ): void {
    if (!instance.willDisconnect || cancelsDisconnect) {
      instance.willDisconnect = disconnectWhenDone;
      instance.gainNode.gain.cancelScheduledValues(when);
      instance.gainNode.gain.setTargetAtTime(
        value,
        when,
        this.secondsToApproximateTimeConstant(fadeDuration),
      );
      if (cancelsDisconnect) {
        this._cancelScheduledCallbacks(instance, when);
      }
      if (disconnectWhenDone) {
        this._scheduleCallback(instance, when + fadeDuration, () =>
          this._disconnect(instance),
        );
      }
    }
  }

  protected _scheduleCallback(
    instance: AudioInstance,
    when: number,
    callback: () => void,
  ): void {
    const delay = when - this._audioContext.currentTime;
    const id = window.setTimeout(callback, delay * 1000);
    instance.scheduled ??= new Map();
    instance.scheduled.set(when, id);
  }

  protected _cancelScheduledCallbacks(
    instance: AudioInstance,
    when?: number,
  ): void {
    if (instance.scheduled) {
      const oldSortedEventTimes = Array.from(instance.scheduled.keys()).sort();
      const newScheduled = new Map<number, number>();
      for (let i = 0; i < oldSortedEventTimes.length; i++) {
        const eventTime = oldSortedEventTimes[i]!;
        const eventId = instance.scheduled.get(eventTime)!;
        if (!when || eventTime >= when) {
          window.clearTimeout(eventId);
        } else {
          newScheduled.set(eventTime, eventId);
        }
      }
      instance.scheduled = newScheduled;
    }
  }

  start(
    when: number = 0,
    fadeDuration = 0,
    gain?: number,
    offset?: number,
    duration?: number,
  ): AudioInstance {
    if (gain != null) {
      this._gain = gain;
    }
    const startGain = fadeDuration > 0 ? 0 : this._gain;
    const endGain = this._gain;
    if (this._loop) {
      const loopingInstance = this._instances.find(
        (instance) => instance.sourceNode.loop,
      );
      if (
        loopingInstance &&
        (!loopingInstance.willDisconnect || when <= loopingInstance.stoppedAt!)
      ) {
        this._fade(loopingInstance, when, endGain, fadeDuration);
        return loopingInstance;
      }
    }
    const instance = this._play(when, startGain, offset, duration);
    if (fadeDuration > 0) {
      instance.fadeIn = { gain: endGain, duration: fadeDuration };
    }
    this._fade(instance, when, endGain, fadeDuration);
    return instance;
  }

  stop(when = 0, fadeDuration = DEFAULT_FADE_DURATION): AudioInstance[] {
    for (const instance of this._instances) {
      instance.stoppedAt = when;
      instance.queueCreatedAt = undefined;
      this._fade(instance, when, 0, fadeDuration, true, true);
    }
    return [...this._instances];
  }

  finishDueStops(when: number): void {
    for (const instance of [...this._instances]) {
      this.finishDueStop(instance, when);
    }
  }

  private finishDueStop(instance: AudioInstance, when: number) {
    if (!instance.willDisconnect || instance.stoppedAt == null || instance.stoppedAt > when) return false;
    this._cancelScheduledCallbacks(instance);
    instance.queueCreatedAt = undefined;
    this._disconnect(instance);
    return true;
  }

  fade(
    when: number,
    fadeDuration = DEFAULT_FADE_DURATION,
    gain?: number,
  ): AudioInstance[] {
    if (gain != null) {
      this._gain = gain;
    }
    for (const instance of this._instances) {
      this._fade(instance, when, this._gain, fadeDuration, false);
    }
    return [...this._instances];
  }

  pause(when: number): AudioInstance[] {
    for (const instance of this._instances) {
      instance.pausedAt ??= when;
      instance.sourceNode.playbackRate.cancelScheduledValues(when);
      instance.sourceNode.playbackRate.setValueAtTime(0, when);
    }
    return [...this._instances];
  }

  unpause(when: number): AudioInstance[] {
    for (const instance of this._instances) {
      const { pausedAt } = instance;
      instance.pausedAt = undefined;
      if (pausedAt !== undefined && instance.startedAt > pausedAt) {
        this._startLater(instance, when - pausedAt);
        continue;
      }
      instance.sourceNode.playbackRate.cancelScheduledValues(when);
      instance.sourceNode.playbackRate.setValueAtTime(1, when);
    }
    return [...this._instances];
  }

  getStartTime() {
    return this._instances[0]?.startedAt ?? null;
  }

  getLoopCount(time: number) {
    const startedAt = this.getStartTime();
    if (startedAt == null) {
      return null;
    }
    const elapsedTime = time - startedAt;
    if (this.loop) {
      return Math.floor(elapsedTime / this.duration);
    }
    return 0;
  }

  getPlaybackPosition(time: number) {
    const startedAt = this.getStartTime();
    if (startedAt == null) {
      return null;
    }
    const elapsedTime = time - startedAt;
    if (this.loop) {
      return elapsedTime % this.duration;
    }
    return Math.min(this.duration, elapsedTime);
  }

  getNextCuePosition(time: number) {
    const playbackPosition = this.getPlaybackPosition(time);
    if (playbackPosition == null) {
      return null;
    }
    const next = this._cues?.find((t) => t >= playbackPosition);
    if (next != null) {
      return next;
    }
    return null;
  }

  getNextCueTime(from: number) {
    if (!this._loop || !this._cues || this._cues.length === 0) {
      return from;
    }
    const startedAt = this._instances[0]?.startedAt;
    if (startedAt == null) {
      return from;
    }
    const cueOffset = this.getNextCuePosition(from);
    if (cueOffset == null) {
      return from;
    }
    const loopCount = this.getLoopCount(from);
    if (loopCount == null) {
      return from;
    }
    return startedAt + loopCount * this.duration + cueOffset;
  }
}
