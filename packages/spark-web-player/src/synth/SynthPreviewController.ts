import type {
  AuditionDefinitionParams,
  DefinitionAuditionOutcome,
} from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import type { SynthTarget } from "@impower/sparkdown/src/compiler/utils/synthInspection";
import type { RenderSynthResult } from "../main/workers/messages/RenderSynthMessage";
import {
  DefinitionPreviewController,
  targetId,
  type DefinitionCommit,
  type DefinitionPreviewHost,
  type DefinitionPreviewState,
  type DraftRecord,
} from "../inspector/DefinitionPreviewController";
import type { DraftValues } from "../inspector/fieldOperations";
import { scriptsAt } from "../inspector/resolveDefinitionAt";
import type { SynthAuditionEdit, SynthAuditionResolution } from "./resolveSynthAudition";

const SAMPLE_RATE = 48_000;
const REPLACE_FADE = 0.005;
const NOTE_RENDER_LIMIT = 48;

const pitchedSynth = (synth: Record<string, unknown>, frequency: number): Record<string, unknown> => ({
  ...synth,
  pitch: { ...(synth["pitch"] as Record<string, unknown> | undefined), frequency },
});

export interface SynthDraft {
  values: DraftValues;
  synth: Record<string, unknown>;
  audio?: RenderSynthResult;
  committed: boolean;
  stale?: boolean;
}

export interface SynthCommitView {
  synth: Record<string, unknown>;
  target: SynthTarget;
}

export type SynthCommit = DefinitionCommit<SynthCommitView>;

export interface SynthPreviewState extends DefinitionPreviewState<SynthTarget, SynthDraft> {
  audio?: RenderSynthResult;
  muted: boolean;
}

export interface SynthPreviewHost extends DefinitionPreviewHost<SynthTarget, SynthPreviewState> {
  render(synth: Synth, sampleRate: number): Promise<RenderSynthResult | undefined>;
  context(): AudioContext | undefined | Promise<AudioContext | undefined>;
  sampleRate?(): number | undefined;
  audition?(edit: SynthAuditionEdit): Promise<SynthAuditionResolution>;
}

export class SynthPreviewController extends DefinitionPreviewController<SynthTarget, SynthPreviewState, RenderSynthResult, SynthCommitView> {
  private audition = 0;
  private source?: { source: AudioBufferSourceNode; gain: GainNode };
  private noteRenders?: { synth: Record<string, unknown>; sampleRate: number; notes: Map<number, Promise<RenderSynthResult | undefined>> };
  private playInspectorAudio = true;
  private prepared?: { target: string; audio: RenderSynthResult };
  private rendering?: number;
  private auditionRequests = 0;
  private auditioning?: { uri: string; version: number; scripts?: Readonly<Record<string, number>>; playing: boolean; cancel(): void };
  private lastAudition?: Promise<unknown>;

  constructor(protected override readonly host: SynthPreviewHost) {
    super(host, (target) => target.synth);
  }

  protected override get noun() {
    return "synth";
  }

  protected override get unavailableMessage() {
    return "Waveform unavailable";
  }

  protected override stateFor(state: DefinitionPreviewState<SynthTarget, unknown>): SynthPreviewState {
    const { target } = state;
    const rate = this.host.sampleRate?.() ?? SAMPLE_RATE;
    const cached = this.prepared?.target === targetId(target) ? this.prepared.audio : undefined;
    const audio = target.synth && cached?.sampleRate === rate ? cached : undefined;
    return {
      target,
      explicit: state.explicit,
      muted: !this.playInspectorAudio,
      message: state.message,
      audio,
      line: state.line,
      character: state.character,
      edited: state.edited,
    };
  }

  protected override cleared(state: SynthPreviewState): SynthPreviewState {
    return { ...state, audio: undefined, message: undefined };
  }

  protected override afterShown(state: SynthPreviewState, request: number, current: () => boolean) {
    const { target } = state;
    if (!target.synth || state.audio) return;
    this.rendering = request;
    const rate = this.host.sampleRate?.() ?? SAMPLE_RATE;
    void this.render(target.synth as unknown as Synth, rate, targetId(target), current).finally(() => {
      if (this.rendering === request) this.rendering = undefined;
    });
  }

  protected override outputReady(state: SynthPreviewState) {
    return Boolean(state.audio || !state.target.synth);
  }

  protected override draftReady(draft: DraftRecord<SynthTarget, RenderSynthResult>) {
    return draft.prepared != null;
  }

  protected override draftView(draft: DraftRecord<SynthTarget, RenderSynthResult>, stale: boolean): SynthDraft {
    return {
      values: draft.values,
      synth: draft.value,
      audio: this.matchesSource(draft.target) ? draft.prepared : undefined,
      committed: draft.committed,
      stale,
    };
  }

  protected override prepareDraft(draft: DraftRecord<SynthTarget, RenderSynthResult>) {
    const rate = this.host.sampleRate?.() ?? SAMPLE_RATE;
    void this.host.render(draft.value as unknown as Synth, rate).then((audio) => {
      if (this.draftRecord?.render !== draft.render || !audio) return;
      this.draftRecord.prepared = audio;
      this.refresh();
    }, (error) => console.warn("Could not render the synth draft", error));
  }

  protected override supersedeOutput() {
    ++this.auditionRequests;
    const bound = this.auditioning;
    if (bound && !bound.playing) this.auditioning = undefined;
    bound?.cancel();
  }

  protected override cancelOutput(retarget: boolean) {
    this.cancelAudio(retarget);
  }

  protected override forgetOutput() {
    this.prepared = undefined;
  }

  protected override preparing(request: number) {
    return this.rendering === request;
  }

  protected override outputInvalidated(uri?: string, version?: number) {
    const bound = this.auditioning;
    if (bound && uri && (uri === bound.uri ? version !== bound.version : bound.scripts != null && Object.hasOwn(bound.scripts, uri))) {
      this.cancelAudio();
    }
  }

  protected override outputStale(uri?: string) {
    if (!this.auditioning) this.cancelAudio(!uri);
  }

  protected override outputRemoved(uri: string) {
    const bound = this.auditioning;
    if (bound && (bound.uri === uri || (bound.scripts != null && Object.hasOwn(bound.scripts, uri)))) this.cancelAudio();
  }

  protected override settling() {
    return this.lastAudition;
  }

  protected override landedEdit(edit: { uri: string; line: number; version: number }) {
    const audition = this.auditionAt(edit);
    this.lastAudition = audition;
    void audition.finally(() => {
      if (this.lastAudition === audition) this.lastAudition = undefined;
    });
  }

  protected override commitView(synth: Record<string, unknown>, target: SynthTarget): SynthCommitView {
    return { synth, target };
  }

  override async auditionAt({ uri, line, version }: Omit<AuditionDefinitionParams, "type">): Promise<DefinitionAuditionOutcome> {
    this.cancelAudio();
    const request = this.auditionRequests;
    const audition = this.host.audition;
    if (!audition || !this.playInspectorAudio || !this.host.eligible()) return "rejected";
    const generation = this.host.sourceGeneration?.(uri);
    let cancel!: () => void;
    const cancelled = new Promise<"superseded">((resolve) => {
      cancel = () => resolve("superseded");
    });
    const bound: NonNullable<SynthPreviewController["auditioning"]> = { uri, version, playing: false, cancel };
    this.auditioning = bound;
    const release = () => {
      if (this.auditioning === bound) this.auditioning = undefined;
    };
    const live = () => request === this.auditionRequests && this.auditioning === bound && this.host.eligible() &&
      this.host.sourceGeneration?.(uri) === generation && (this.host.sourceVersion?.(uri) ?? version) === version &&
      (!bound.scripts || scriptsAt({ version: (script) => this.host.sourceVersion?.(script) }, bound.scripts));
    const resolving = audition({ uri, line, version, generation, sampleRate: this.host.sampleRate?.() ?? SAMPLE_RATE })
      .catch((error): SynthAuditionResolution => {
        console.warn("Could not audition the synth edit", error);
        return { outcome: "rejected" };
      });
    const resolved = await Promise.race([resolving, cancelled]);
    if (resolved === "superseded" || resolved.outcome !== "ready") {
      release();
      return resolved === "superseded" ? resolved : resolved.outcome;
    }
    bound.scripts = resolved.scripts;
    if (!live()) {
      release();
      return "superseded";
    }
    const played = await Promise.race([
      this.start(resolved.synth, resolved.audio, live, {
        started: () => {
          bound.playing = true;
        },
        ended: release,
      }),
      cancelled.then(() => false),
    ]);
    if (!played) release();
    return played ? "played" : "superseded";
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

  override setAudio(enabled: boolean) {
    if (this.playInspectorAudio === enabled) return;
    this.playInspectorAudio = enabled;
    if (!enabled) this.cancelAudio();
    if (this.state) this.show({ ...this.state, muted: !enabled });
  }

  cancelAudio = (retarget = false) => {
    if (retarget && this.auditioning) return;
    const bound = this.auditioning;
    this.auditioning = undefined;
    ++this.auditionRequests;
    bound?.cancel();
    this.stopPlayback();
  };

  private stopPlayback() {
    ++this.audition;
    const playing = this.source;
    this.source = undefined;
    if (!playing) return;
    const { source, gain } = playing;
    try {
      const now = source.context.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + REPLACE_FADE);
      source.stop(now + REPLACE_FADE);
    } catch {
      try {
        source.stop();
      } catch (error) {
        console.warn("Could not stop the replaced audition", error);
      }
      source.disconnect();
      gain.disconnect();
    }
  }

  private playingSynth(): Record<string, unknown> | undefined {
    const draft = this.draftRecord;
    if (draft) return this.playable(draft) ? draft.value : undefined;
    return this.state?.target.synth;
  }

  private noteRender(synth: Record<string, unknown>, frequency: number, sampleRate: number) {
    if (this.noteRenders?.synth !== synth || this.noteRenders.sampleRate !== sampleRate) {
      this.noteRenders = { synth, sampleRate, notes: new Map() };
    }
    const { notes } = this.noteRenders;
    let rendering = notes.get(frequency);
    if (!rendering) {
      const pending: Promise<RenderSynthResult | undefined> = this.host.render(pitchedSynth(synth, frequency) as unknown as Synth, sampleRate)
        .catch((error) => {
          console.warn("Could not render the tried note", error);
          return undefined;
        })
        .then((audio) => {
          if (!audio && notes.get(frequency) === pending) notes.delete(frequency);
          return audio;
        });
      rendering = pending;
      notes.set(frequency, rendering);
      if (notes.size > NOTE_RENDER_LIMIT) notes.delete(notes.keys().next().value!);
    }
    return rendering;
  }

  prepareNote = (frequency: number) => {
    const synth = this.playingSynth();
    if (synth && this.playInspectorAudio) void this.noteRender(synth, frequency, this.host.sampleRate?.() ?? SAMPLE_RATE);
  };

  playNote = async (frequency: number): Promise<boolean> => {
    const synth = this.playingSynth();
    if (!synth || !this.playInspectorAudio) return false;
    this.cancelAudio();
    const request = this.auditionRequests;
    const still = () => request === this.auditionRequests && this.playingSynth() === synth;
    const audio = await this.noteRender(synth, frequency, this.host.sampleRate?.() ?? SAMPLE_RATE);
    if (!audio || !still()) return false;
    return this.start(pitchedSynth(synth, frequency), audio, still);
  };

  play = async () => {
    const state = this.state;
    const draft = this.draftRecord;
    if (!state?.target.synth) return;
    this.cancelAudio();
    if (draft) {
      if (this.playable(draft)) await this.start(draft.value, draft.prepared, () => this.playable(draft));
      return;
    }
    if (state.audio) await this.start(state.target.synth, state.audio);
  };

  private async start(
    synth: Record<string, unknown>,
    prepared?: RenderSynthResult,
    still: () => boolean = () => true,
    hooks: { started?(): void; ended?(): void } = {},
  ): Promise<boolean> {
    const state = this.state;
    if (!this.playInspectorAudio || !this.host.eligible()) return false;
    this.stopPlayback();
    const audition = this.audition;
    const current = () => audition === this.audition && this.host.eligible() && still();
    try {
      const context = await this.host.context();
      if (!current() || !context) return false;
      if (context.state !== "running") {
        if (this.state) this.show({ ...this.state, message: "Press Play again to enable audio" });
        await context.resume().catch((error) => {
          if (current()) console.warn("Could not activate audio for the selected synth", state?.target, error);
        });
      }
      if (!current() || context.state !== "running") return false;
      let audio = prepared;
      if (!audio || (context.sampleRate && context.sampleRate !== audio.sampleRate)) {
        audio = state && synth === state.target.synth
          ? await this.render(synth as unknown as Synth, context.sampleRate, targetId(state.target), current)
          : await this.host.render(synth as unknown as Synth, context.sampleRate);
        if (!audio || !current()) return false;
      }
      const buffer = context.createBuffer(1, audio.samples.length, audio.sampleRate);
      buffer.copyToChannel(audio.samples, 0);
      const source = context.createBufferSource();
      const gain = context.createGain();
      gain.gain.value = Number(synth["volume"] ?? 1);
      source.buffer = buffer;
      const playing = { source, gain };
      source.onended = () => {
        if (this.source === playing) this.source = undefined;
        hooks.ended?.();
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
      this.source = playing;
      hooks.started?.();
      if (this.state?.message !== this.state?.target.hint && this.state) {
        this.show({ ...this.state, message: this.state.target.hint });
      }
      return true;
    } catch (error) {
      if (current() && this.state) {
        console.warn("Could not play the selected synth", state?.target, error);
        this.show({ ...this.state, message: "Audition unavailable" });
      }
      return false;
    }
  }
}
