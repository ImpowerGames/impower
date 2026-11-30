import type { SynthPreviewPoint } from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";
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

export type SynthSelectionResult = boolean | "needs-compilation" | undefined;

interface SynthPreviewHost {
  lookup(point: SynthPreviewPoint): Promise<SynthLookupResult>;
  sourceVersion?(uri: string): number | undefined;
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
  private explicitSourceVerified = false;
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

  get awaitingCompilation() {
    return this.state != null && !this.state.target.scripts;
  }

  get locked() {
    return this.explicit;
  }

  async select(point: SynthPreviewPoint | undefined, explicit = false): Promise<SynthSelectionResult> {
    if (!explicit || point !== this.point) {
      this.explicitTarget = undefined;
      this.explicitSourceVerified = explicit && point?.sourceVersion != null &&
        this.host.sourceVersion?.(point.uri) === point.sourceVersion;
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
    try {
      const target = await this.host.lookup(point);
      if (!current()) return;
      this.replacingTarget = false;
      if (target === undefined) return;
      if (target === "needs-compilation") return target;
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
      if (explicit) this.explicitTarget = { name: target.name, parent: target.parent };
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
      return true;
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

  refresh() {
    return this.select(this.point, this.explicit);
  }

  invalidate(uri?: string, changes?: readonly SparkdownDocumentContentChangeEvent[]) {
    const point = this.point;
    if (this.explicit && point && point.uri === uri && changes) {
      if (!this.explicitTarget &&
          ((point.sourceVersion != null && !this.explicitSourceVerified) ||
            changes.some(change => !("range" in change) || change.range.start.line <= point.line))) {
        this.clear();
        return true;
      }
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
      if (line !== point.line || point.sourceVersion != null) this.point = { uri: point.uri, line };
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
    if (this.point?.uri === uri || this.state?.target.uri === uri) this.clear();
    else if (this.state?.target.scripts && Object.hasOwn(this.state.target.scripts, uri)) this.invalidate(uri);
  }

  blur = () => {
    this.cancelAudio();
    if (this.replacingTarget || this.rendering === this.request) {
      ++this.request;
      this.interrupted = true;
    }
  };

  focus = () => {
    if (!this.interrupted || !this.point) return;
    if (this.host.resume) this.host.resume(this.point, this.explicit);
    else void this.refresh();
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
