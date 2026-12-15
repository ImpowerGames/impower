import { AudioClockMessage } from "@impower/spark-engine/src/game/modules/audio/classes/messages/AudioClockMessage";
import type { LoadAudioPlayerParams } from "@impower/spark-engine/src/game/modules/audio/types/LoadAudioPlayerParams";
import { AudioClock } from "../../src/app/AudioClock";
import AudioManager from "../../src/app/managers/AudioManager";

class StandInParam {
  private target?: { initial: number; value: number; time: number; constant: number };

  constructor(private level: number, private now?: () => number) {}

  get value() {
    const target = this.target;
    if (!target || !this.now) return this.level;
    const elapsed = Math.max(0, this.now() - target.time);
    return target.value + (target.initial - target.value) * Math.exp(-elapsed / target.constant);
  }

  set value(value: number) {
    this.level = value;
    this.target = undefined;
  }

  cancelScheduledValues(time: number) {
    if (this.target && this.target.time >= time) this.target = undefined;
  }

  setValueAtTime(value: number) {
    this.value = value;
  }

  setTargetAtTime(value: number, time: number, constant: number) {
    if (this.now && constant > 0) {
      this.target = { initial: this.value, value, time, constant };
    } else {
      this.value = value;
    }
  }
}

class StandInNode {
  outputs: StandInNode[] = [];
  gain?: StandInParam;
  connect(to: StandInNode) {
    this.outputs.push(to);
    return to;
  }
  disconnect() {
    this.outputs.length = 0;
  }
  reaches(destination: StandInNode): boolean {
    if (this === destination) {
      return true;
    }
    if (this.gain && this.gain.value <= 0) {
      return false;
    }
    return this.outputs.some((node) => node.reaches(destination));
  }
}

export interface StandInBuffer {
  key: string;
  duration: number;
  length: number;
  samples?: Float32Array;
}

export class StandInSource extends StandInNode {
  detune = new StandInParam(0);
  playbackRate = new StandInParam(1);
  loop = false;
  buffer: StandInBuffer | null = null;
  startedAt?: number;
  offset?: number;
  stopped = false;
  constructor(protected destination: StandInNode) {
    super();
  }
  addEventListener() {}
  removeEventListener() {}
  start(when: number, offset?: number) {
    this.startedAt = when;
    this.offset = offset;
  }
  heardAt(time: number): boolean {
    if (!this.sounding || this.startedAt == null || time < this.startedAt) {
      return false;
    }
    if (this.loop) {
      return true;
    }
    const position = (this.offset ?? 0) + (time - this.startedAt);
    return position < (this.buffer?.duration ?? 0);
  }
  stop() {
    this.stopped = true;
  }
  get key(): string {
    return this.buffer?.key ?? "";
  }
  get sounding(): boolean {
    return (
      this.startedAt != null &&
      !this.stopped &&
      this.playbackRate.value > 0 &&
      this.reaches(this.destination)
    );
  }
}

class StandInMovieSource extends StandInNode {
  constructor(
    readonly mediaElement: HTMLMediaElement,
    protected destination: StandInNode,
  ) {
    super();
  }
  get sounding(): boolean {
    return (
      !this.mediaElement.paused &&
      !this.mediaElement.muted &&
      this.reaches(this.destination)
    );
  }
}

export interface StandInAudio {
  readonly sources: StandInSource[];
  readonly buffers: StandInBuffer[];
  readonly pageSyntheses: number;
  holdSynth?: Promise<void>;
  readonly running: boolean;
  readonly currentTime: number;
  sourcesOf(key: string): StandInSource[];
  sounding(): string[];
  movieSounding(video: HTMLMediaElement): boolean;
  start(): void;
  attach(
    app: any,
    emit: (message: unknown) => void,
    now?: () => number,
  ): AudioManager;
}

export function createStandInAudio(
  options: { running?: boolean; timed?: boolean; synthesises?: boolean; fadeTails?: boolean } = {},
): StandInAudio {
  let clockNow: (() => number) | undefined;
  const sources: StandInSource[] = [];
  const buffers: StandInBuffer[] = [];
  let pageSyntheses = 0;
  const movies: StandInMovieSource[] = [];
  const destination = new StandInNode();
  const gainNode = () => {
    const node = new StandInNode();
    node.gain = new StandInParam(1, options.fadeTails ? () => context.currentTime : undefined);
    return node;
  };
  const context = {
    get currentTime() {
      return clockNow ? clockNow() / 1000 : 0;
    },
    sampleRate: 48000,
    state: (options.running === false ? "suspended" : "running") as AudioContextState,
    outputLatency: 0,
    destination,
    createGain: gainNode,
    createAnalyser: () =>
      Object.assign(new StandInNode(), {
        fftSize: 2048,
        getFloatTimeDomainData() {},
      }),
    createBuffer: (_channels: number, length: number) => {
      const buffer: StandInBuffer & { copyToChannel(source: Float32Array): void } = {
        key: "",
        duration: length / 48000,
        length,
        copyToChannel(source: Float32Array) {
          buffer.samples = Float32Array.from(source);
        },
      };
      buffers.push(buffer);
      return buffer;
    },
    createBufferSource: () => {
      const source = new StandInSource(destination);
      sources.push(source);
      return source;
    },
    createMediaElementSource: (mediaElement: HTMLMediaElement) => {
      const source = new StandInMovieSource(mediaElement, destination);
      Object.assign(source, { context });
      movies.push(source);
      return source;
    },
  };
  let attached: { app: any; manager: AudioManager; emit: (m: unknown) => void } | undefined;
  const audio: StandInAudio = {
    sources,
    buffers,
    get pageSyntheses() {
      return pageSyntheses;
    },
    get running() {
      return context.state === "running";
    },
    get currentTime() {
      return context.currentTime;
    },
    sourcesOf: (key) => sources.filter((s) => s.key.split("~")[0] === key),
    sounding: () => [
      ...new Set(sources.filter((s) => s.sounding).map((s) => s.key.split("~")[0]!)),
    ],
    movieSounding: (video) =>
      movies.some((m) => m.mediaElement === video && m.sounding),
    start() {
      context.state = "running";
      if (!attached) {
        return;
      }
      attached.app.audioContext = context;
      attached.app.audioClock.setContext(context);
      attached.manager.onAudioContextRunning();
      attached.emit(
        AudioClockMessage.type.notification(attached.app.audioClock.read()),
      );
    },
    attach(app, emit, now) {
      if (options.timed && now) {
        clockNow = now;
      }
      app.audioClock = new AudioClock(0, clockNow ?? (() => 0));
      if (context.state === "running") {
        app.audioContext = context;
        app.audioClock.setContext(context);
      } else {
        app.audioContext = undefined;
      }
      const manager = new (class extends AudioManager {
        protected override async loadAudioBuffer(
          params: LoadAudioPlayerParams,
        ): Promise<AudioBuffer> {
          if (options.synthesises && params.synth && params.tones) {
            await audio.holdSynth;
            if (!params.samples) {
              pageSyntheses += 1;
            }
            const buffer = await super.loadAudioBuffer(params);
            (buffer as unknown as StandInBuffer).key = params.key;
            return buffer;
          }
          return {
            key: params.key,
            duration: 4,
            length: 4 * 48000,
          } as unknown as AudioBuffer;
        }
      })(app);
      app.audio = manager;
      attached = { app, manager, emit };
      return manager;
    },
  };
  return audio;
}
