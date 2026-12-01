import { advanceUnboundSynthPoint, type SynthPreviewPoint } from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import type { InspectSynthResult, SynthLookupResult } from "@impower/sparkdown/src/compiler/classes/messages/InspectSynthMessage";
import type { SparkdownDocumentContentChangeEvent } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import type { RenderSynthResult } from "../main/workers/messages/RenderSynthMessage";

const SAMPLE_RATE = 48_000;

const targetId = ({ uri, version, projectRevision, name, range }: NonNullable<InspectSynthResult>) =>
  JSON.stringify([uri, version, projectRevision, name, range.start.line, range.start.character]);

export interface SynthPreviewState {
  target: NonNullable<InspectSynthResult>;
  audio?: RenderSynthResult;
  message?: string;
  explicit: boolean;
  muted: boolean;
}

export type SynthSelectionResult = boolean | { compileUri: string; showing: boolean; point: SynthPreviewPoint } | undefined;

export type SynthCommandState = "pending" | "admitted" | "rejected" | "retired";

export interface SynthCommandView {
  readonly point: Readonly<SynthPreviewPoint>;
  readonly generation?: number;
  readonly verified: boolean;
  readonly state: SynthCommandState;
  readonly attempt: number;
  readonly parked?: "window" | "source";
  readonly interrupted: boolean;
}

interface SynthCommand extends SynthCommandView {
  point: SynthPreviewPoint;
  state: SynthCommandState;
  attempt: number;
  parked?: "window" | "source";
  interrupted: boolean;
  progress: Promise<void>;
  wake: () => void;
  readonly admit?: (point: SynthPreviewPoint) => void;
  readonly settle: (result: SynthSelectionResult) => void;
}

interface SynthPreviewHost {
  lookup(point: SynthPreviewPoint): Promise<SynthLookupResult>;
  sourceVersion?(uri: string): number | undefined;
  sourceGeneration?(uri: string): number | undefined;
  render(synth: Synth, sampleRate: number): Promise<RenderSynthResult | undefined>;
  context(): AudioContext | undefined | Promise<AudioContext | undefined>;
  sampleRate?(): number | undefined;
  eligible(): boolean;
  resume?(point: SynthPreviewPoint, explicit: boolean): void;
  change(state: SynthPreviewState | null): void;
}

export class SynthPreviewController {
  private request = 0;
  private audition = 0;
  private source?: AudioBufferSourceNode;
  private state: SynthPreviewState | null = null;
  private point?: SynthPreviewPoint;
  private explicit = false;
  private explicitTarget?: Pick<NonNullable<InspectSynthResult>, "name" | "parent">;
  private readonly pendingCommands: SynthCommand[] = [];
  private readonly admitting = new Set<SynthCommand>();
  private readonly compiledRevisions = new Map<string, { generation?: number; version: number }>();
  private shownGeneration?: number;
  private playInspectorAudio = true;
  private prepared?: { target: string; audio: RenderSynthResult };
  private interrupted = false;
  private replacingTarget = false;
  private rendering?: number;

  constructor(private readonly host: SynthPreviewHost) {}

  private show(state: SynthPreviewState | null) {
    this.state = state;
    this.host.change(state);
  }

  get showing() {
    return this.state != null;
  }

  get selection() {
    return this.point;
  }

  get commands(): readonly SynthCommandView[] {
    return this.pendingCommands;
  }

  get explicitSelections() {
    const points = this.pendingCommands.map(({ point }) => point);
    if (this.explicit && this.point) points.unshift(this.point);
    return points;
  }

  async select(point: SynthPreviewPoint | undefined, explicit = false, admit?: (point: SynthPreviewPoint) => void): Promise<SynthSelectionResult> {
    if (explicit && point && point !== this.point) {
      if (!this.host.eligible()) return;
      return new Promise<SynthSelectionResult>((settle) => {
        const known = this.host.sourceVersion?.(point.uri);
        const ahead = point.sourceVersion != null && known != null && point.sourceVersion > known;
        const command: SynthCommand = {
          point,
          generation: this.host.sourceGeneration?.(point.uri),
          verified: point.sourceVersion == null || point.sourceVersion === known || ahead,
          state: "pending",
          attempt: 0,
          interrupted: false,
          progress: Promise.resolve(),
          wake: () => {},
          admit,
          settle,
        };
        this.pendingCommands.push(command);
        if (ahead && !this.compiledAt(command)) {
          command.parked = "source";
        } else {
          this.attempt(command);
        }
      });
    }
    if (!explicit) this.retireCommands();
    return this.display(point, explicit, undefined, admit);
  }

  private replaced(command: SynthCommand) {
    return command.generation !== this.host.sourceGeneration?.(command.point.uri);
  }

  private compiledAt(command: SynthCommand) {
    const { uri, sourceVersion } = command.point;
    const compiled = this.compiledRevisions.get(uri);
    return compiled != null && sourceVersion != null && compiled.generation === command.generation && compiled.version >= sourceVersion;
  }

  private retireReplaced() {
    for (const command of [...this.pendingCommands]) {
      if (this.replaced(command)) this.end(command, "retired");
    }
  }

  async compiled(scripts: Readonly<Record<string, number>>, sources?: Readonly<Record<string, number>>) {
    this.retireReplaced();
    const generationOf = (uri: string) =>
      sources ? (Object.hasOwn(sources, uri) ? sources[uri] : null) : this.host.sourceGeneration?.(uri);
    for (const [uri, version] of Object.entries(scripts)) {
      const generation = generationOf(uri);
      if (generation === null) continue;
      const previous = this.compiledRevisions.get(uri);
      if (!previous || (generation ?? 0) > (previous.generation ?? 0) ||
          (generation === previous.generation && version > previous.version)) {
        this.compiledRevisions.set(uri, { generation, version });
      }
    }
    for (const command of [...this.pendingCommands]) {
      const { uri, sourceVersion } = command.point;
      if (command.parked !== "source" || !Object.hasOwn(scripts, uri)) continue;
      if (generationOf(uri) === command.generation && scripts[uri] === sourceVersion) this.attempt(command);
    }
    for (;;) {
      const waiting = [...this.pendingCommands.filter(command => command.parked == null), ...this.admitting]
        .filter(command => Object.hasOwn(scripts, command.point.uri));
      if (!waiting.length) return;
      await Promise.race(waiting.map(command => command.progress));
    }
  }

  private touch(command: SynthCommand) {
    const wake = command.wake;
    command.progress = new Promise((resolve) => { command.wake = resolve; });
    wake();
  }

  private attempt(command: SynthCommand) {
    void this.lookUp(command);
    this.touch(command);
  }

  private async lookUp(command: SynthCommand) {
    const attempt = ++command.attempt;
    command.parked = undefined;
    let result: SynthLookupResult;
    let failed = false;
    try {
      result = await this.host.lookup(command.point);
    } catch (error) {
      failed = true;
      if (command.state === "pending" && command.attempt === attempt) {
        console.warn("Could not resolve the selected synth", command.point, error);
      }
    }
    if (command.state !== "pending" || command.attempt !== attempt) return;
    if (this.replaced(command)) {
      this.end(command, "retired");
      return;
    }
    if (command.interrupted || !this.host.eligible()) {
      command.parked = "window";
      this.touch(command);
      return;
    }
    if (result === undefined) {
      const { uri, sourceVersion } = command.point;
      if (!failed && command.verified && sourceVersion != null && sourceVersion !== this.host.sourceVersion?.(uri)) {
        command.parked = "source";
        this.touch(command);
        return;
      }
      this.end(command, "rejected");
      return;
    }
    const index = this.pendingCommands.indexOf(command);
    for (const older of this.pendingCommands.slice(0, index)) this.end(older, "retired");
    this.pendingCommands.splice(this.pendingCommands.indexOf(command), 1);
    command.state = "admitted";
    this.shownGeneration = command.generation;
    this.admitting.add(command);
    try {
      command.settle(await this.display(command.point, true, result, command.admit));
    } finally {
      this.admitting.delete(command);
      this.touch(command);
    }
  }

  private end(command: SynthCommand, state: "rejected" | "retired") {
    const index = this.pendingCommands.indexOf(command);
    if (index >= 0) this.pendingCommands.splice(index, 1);
    command.state = state;
    command.settle(undefined);
    this.touch(command);
  }

  private retireCommands() {
    for (const command of [...this.pendingCommands]) this.end(command, "retired");
  }

  private async display(
    point: SynthPreviewPoint | undefined,
    explicit: boolean,
    admitted: SynthLookupResult,
    admit?: (point: SynthPreviewPoint) => void,
  ): Promise<SynthSelectionResult> {
    if (point) admit?.(point);
    if (!explicit || point !== this.point) {
      this.explicitTarget = undefined;
    }
    this.point = point;
    this.explicit = explicit;
    this.interrupted = false;
    const previous = this.state;
    this.cancelAudio();
    const request = ++this.request;
    if (!point || !this.host.eligible()) {
      this.replacingTarget = false;
      this.prepared = undefined;
      this.show(null);
      return false;
    }
    this.replacingTarget = true;
    if (previous?.target.uri !== point.uri ||
        point.line < previous.target.range.start.line ||
        point.line > previous.target.range.end.line) {
      this.show(null);
    } else {
      this.show({ ...previous, audio: undefined, message: undefined, explicit });
    }
    const current = () => request === this.request && this.host.eligible();
    const generation = admitted === undefined ? this.host.sourceGeneration?.(point.uri) : this.shownGeneration;
    try {
      const result = admitted === undefined ? await this.host.lookup(point) : admitted;
      if (!current()) return;
      if (admitted === undefined && generation !== this.host.sourceGeneration?.(point.uri)) return;
      this.replacingTarget = false;
      if (result === undefined) {
        if (explicit && this.shownGeneration !== this.host.sourceGeneration?.(point.uri)) {
          this.point = undefined;
          this.explicit = false;
          this.explicitTarget = undefined;
          this.prepared = undefined;
          this.show(null);
          return false;
        }
        return;
      }
      const compile = result && "compileUri" in result ? result : undefined;
      const target = result && "compileUri" in result ? result.target : result;
      if (compile && !target) return { compileUri: compile.compileUri, showing: false, point };
      const held = this.explicitTarget;
      if (!target || (held && (target.name !== held.name || target.parent !== held.parent))) {
        if (explicit) {
          this.point = undefined;
          this.explicit = false;
          this.explicitTarget = undefined;
        }
        this.prepared = undefined;
        this.show(null);
        return false;
      }
      if (explicit) {
        this.explicitTarget = { name: target.name, parent: target.parent };
        this.shownGeneration = generation;
      }
      const id = targetId(target);
      const rate = this.host.sampleRate?.() ?? SAMPLE_RATE;
      const cached = this.prepared?.target === id ? this.prepared.audio : undefined;
      const audio = target.synth && cached?.sampleRate === rate ? cached : undefined;
      this.show({
        target,
        explicit,
        muted: !this.playInspectorAudio,
        message: target.diagnostic ?? target.hint,
        audio,
      });
      if (target.synth && !audio) {
        this.rendering = request;
        void this.render(target.synth as unknown as Synth, rate, id, current).finally(() => {
          if (this.rendering === request) this.rendering = undefined;
        });
      }
      return compile ? { compileUri: compile.compileUri, showing: true, point } : true;
    } catch (error) {
      if (!current()) return;
      console.warn("Could not resolve the selected synth", point, error);
      this.replacingTarget = false;
      this.show(this.state ? { ...this.state, message: "Waveform unavailable" } : null);
      return this.showing;
    }
  }

  private async render(synth: Synth, sampleRate: number, target: string, current: () => boolean) {
    try {
      const audio = await this.host.render(synth, sampleRate);
      if (current() && this.state) {
        this.prepared = audio ? { target, audio } : undefined;
        this.show({ ...this.state, audio, message: audio ? this.state.target.hint : "Waveform unavailable" });
        return audio;
      }
    } catch (error) {
      if (current() && this.state) {
        console.warn("Could not render the selected synth", this.state.target, error);
        this.show({ ...this.state, message: "Waveform unavailable" });
      }
    }
    return undefined;
  }

  invalidate(uri?: string, changes?: readonly SparkdownDocumentContentChangeEvent[], version?: number) {
    if (changes && version != null) {
      for (const command of [...this.pendingCommands]) {
        if (command.point.uri !== uri) continue;
        const next = command.verified && !this.replaced(command) ? advanceUnboundSynthPoint(command.point, version, changes) : undefined;
        if (!next) {
          this.end(command, "retired");
        } else if (next !== command.point) {
          command.point = next;
          if (this.compiledAt(command)) {
            this.attempt(command);
          } else {
            command.attempt += 1;
            command.parked = "source";
            this.touch(command);
          }
        }
      }
    }
    const point = this.point;
    if (this.explicit && point && point.uri === uri && changes) {
      if (!this.explicitTarget && version != null) {
        const next = advanceUnboundSynthPoint(point, version, changes);
        if (!next) {
          ++this.request;
          this.point = undefined;
          this.explicit = false;
          this.replacingTarget = false;
          this.prepared = undefined;
          this.cancelAudio();
          this.show(null);
          return true;
        }
        this.point = next;
      } else {
        let line = point.line;
        for (const change of changes) {
          if (!("range" in change) || change.range.start.line > line) continue;
          const { range } = change;
          const lines = change.text.split(/\r\n|\r|\n/).length - 1;
          if (range.end.line < line || (range.end.line === line && range.end.character === 0)) {
            line += lines - (range.end.line - range.start.line);
          } else if (range.start.line < line) {
            line = range.start.line + lines;
          }
        }
        const sourceVersion = point.sourceVersion == null ? undefined : version;
        if (line !== point.line || sourceVersion !== point.sourceVersion) {
          this.point = { uri: point.uri, line, sourceVersion };
        }
      }
    }
    const scripts = this.state?.target.scripts;
    if (uri && this.point?.uri !== uri &&
        (this.replacingTarget || !scripts || !Object.hasOwn(scripts, uri))) return false;
    ++this.request;
    this.cancelAudio();
    if (this.state) this.show({ ...this.state, audio: undefined, message: undefined });
    return false;
  }

  move(point: SynthPreviewPoint) {
    const target = this.state?.target;
    this.retireCommands();
    this.point = point;
    this.explicit = false;
    this.explicitTarget = undefined;
    if (!target || target.uri !== point.uri || point.line < target.range.start.line ||
        point.line > target.range.end.line) {
      this.replacingTarget ||= this.showing;
      ++this.request;
      this.cancelAudio();
      this.show(null);
    } else {
      this.invalidate();
    }
  }

  remove(uri: string) {
    for (const command of [...this.pendingCommands]) {
      if (command.point.uri === uri && this.replaced(command)) this.end(command, "retired");
    }
    if (this.point?.uri === uri || this.state?.target.uri === uri) {
      void this.display(undefined, false, undefined);
    } else if (this.state?.target.scripts && Object.hasOwn(this.state.target.scripts, uri)) {
      this.invalidate(uri);
    }
  }

  blur = () => {
    this.cancelAudio();
    for (const command of this.pendingCommands) command.interrupted = true;
    if (this.replacingTarget || this.rendering === this.request) {
      ++this.request;
      this.interrupted = true;
    }
  };

  focus = () => {
    for (const command of [...this.pendingCommands]) {
      command.interrupted = false;
      if (command.parked === "window") this.attempt(command);
    }
    const point = this.point;
    if (!this.interrupted || !point || (!this.explicit && this.pendingCommands.length)) return;
    if (this.host.resume) this.host.resume(point, this.explicit);
    else void this.select(point, this.explicit);
  };

  clear() {
    void this.select(undefined);
  }

  setAudio(enabled: boolean) {
    if (this.playInspectorAudio === enabled) return;
    this.playInspectorAudio = enabled;
    if (!enabled) this.cancelAudio();
    if (this.state) this.show({ ...this.state, muted: !enabled });
  }

  cancelAudio = () => {
    ++this.audition;
    const source = this.source;
    this.source = undefined;
    if (source) {
      source.stop();
      source.disconnect();
    }
  };

  play = async () => {
    const state = this.state;
    let audio = state?.audio;
    if (!state?.target.synth || !audio || !this.playInspectorAudio || !this.host.eligible()) return;
    this.cancelAudio();
    const audition = this.audition;
    const current = () => audition === this.audition && this.host.eligible();
    try {
      const context = await this.host.context();
      if (!current() || !context) return;
      if (context.state !== "running") {
        if (this.state) this.show({ ...this.state, message: "Press Play again to enable audio" });
        await context.resume().catch((error) => {
          if (current()) console.warn("Could not activate audio for the selected synth", state.target, error);
        });
      }
      if (!current() || context.state !== "running") return;
      if (context.sampleRate && context.sampleRate !== audio.sampleRate) {
        audio = await this.render(state.target.synth as unknown as Synth, context.sampleRate, targetId(state.target), current);
        if (!audio || !current()) return;
      }
      const buffer = context.createBuffer(1, audio.samples.length, audio.sampleRate);
      buffer.copyToChannel(audio.samples, 0);
      const source = context.createBufferSource();
      const gain = context.createGain();
      gain.gain.value = Number(this.state?.target.synth?.["volume"] ?? 1);
      source.buffer = buffer;
      source.onended = () => {
        if (this.source === source) this.source = undefined;
        source.disconnect();
        gain.disconnect();
      };
      try {
        source.connect(gain).connect(context.destination);
        source.start();
      } catch (error) {
        source.disconnect();
        gain.disconnect();
        throw error;
      }
      this.source = source;
      if (this.state?.message !== this.state?.target.hint && this.state) {
        this.show({ ...this.state, message: this.state.target.hint });
      }
    } catch (error) {
      if (current() && this.state) {
        console.warn("Could not play the selected synth", state.target, error);
        this.show({ ...this.state, message: "Audition unavailable" });
      }
    }
  };
}
