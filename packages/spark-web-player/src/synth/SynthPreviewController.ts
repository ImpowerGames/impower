import { advanceUnboundSynthPoint, type ApplySynthEditParams, type SynthPreviewPoint } from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";
import type { EditSynthParams } from "@impower/sparkdown/src/compiler/classes/messages/EditSynthMessage";
import type { SynthEditResult, SynthOperation } from "@impower/sparkdown/src/compiler/utils/synthFieldSources";
import { applySynthValues, valueAt, type SynthDraftValues } from "./synthFieldOperations";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import type { InspectSynthResult, SynthLookupResult } from "@impower/sparkdown/src/compiler/classes/messages/InspectSynthMessage";
import type { SparkdownDocumentContentChangeEvent } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import type { RenderSynthResult } from "../main/workers/messages/RenderSynthMessage";

const SAMPLE_RATE = 48_000;

const targetId = ({ uri, version, projectRevision, name, range }: NonNullable<InspectSynthResult>) =>
  JSON.stringify([uri, version, projectRevision, name, range.start.line, range.start.character]);

export interface SynthDraft {
  values: SynthDraftValues;
  synth: Record<string, unknown>;
  audio?: RenderSynthResult;
  committed: boolean;
}

export interface SynthPreviewState {
  target: NonNullable<InspectSynthResult>;
  audio?: RenderSynthResult;
  message?: string;
  explicit: boolean;
  muted: boolean;
  draft?: SynthDraft;
}

const targetKey = ({ uri, name, parent, range }: NonNullable<InspectSynthResult>) =>
  JSON.stringify([uri, name, parent ?? null, range.start.line]);

interface DraftRecord extends SynthDraft {
  key: string;
  render: number;
  version: number;
  audioFor?: string;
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
  edit?(params: EditSynthParams): Promise<SynthEditResult>;
  apply?(params: ApplySynthEditParams): Promise<{ applied: boolean; version?: number }>;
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
  private waveform?: { target: string; promise: Promise<RenderSynthResult | undefined> };
  private interrupted = false;
  private replacingTarget = false;
  private rendering?: number;

  private draftRecord?: DraftRecord;
  private draftRenders = 0;
  private gestures = 0;
  private auditions = 0;
  private unshownAuditions = 0;
  private unshownPlayback = false;
  private applying?: string;
  private ownEdit?: { uri: string; version?: number; generation?: number };
  private removed?: { key: string; version?: number; group: string; values: SynthDraftValues };
  private readonly noticed = new Map<string, { generation?: number; version: number }>();
  private readonly noticeWaiters = new Set<() => void>();
  private readonly staleUris = new Set<string>();
  private gestureStart?: { key: string; base: Record<string, string> };

  constructor(private readonly host: SynthPreviewHost) {}

  private show(state: SynthPreviewState | null) {
    this.state = state;
    const draft = this.draftRecord;
    if (draft && (!state || draft.key !== targetKey(state.target) ||
        (draft.committed && state.target.version > draft.version && (state.audio || !state.target.synth)))) {
      this.draftRecord = undefined;
    }
    const current = this.draftRecord;
    this.host.change(state && current && state.target.synth
      ? { ...state, draft: { values: current.values, synth: current.synth, audio: current.audio, committed: current.committed } }
      : state);
  }

  private refresh() {
    this.show(this.state);
  }

  get draft(): SynthDraft | undefined {
    return this.draftRecord;
  }

  private shownBase(target: NonNullable<InspectSynthResult>) {
    const draft = this.draftRecord;
    return draft?.committed && draft.key === targetKey(target) ? draft.synth : target.synth;
  }

  private pendingValues(key: string, target: NonNullable<InspectSynthResult>): SynthDraftValues {
    const draft = this.draftRecord;
    return draft?.committed && draft.key === key && target.version <= draft.version ? draft.values : {};
  }

  private noticedVersion(uri: string) {
    const noticed = this.noticed.get(uri);
    return noticed && noticed.generation === this.host.sourceGeneration?.(uri) ? noticed.version : 0;
  }

  private revisions(target: NonNullable<InspectSynthResult>) {
    return Object.keys(target.scripts ?? {}).filter((uri) => uri !== target.uri)
      .map((uri) => `${uri} ${this.host.sourceGeneration?.(uri)} ${this.host.sourceVersion?.(uri)}`).join("\n");
  }

  private dependenciesCurrent(target: NonNullable<InspectSynthResult>) {
    return Object.entries(target.scripts ?? {}).every(([uri, version]) => {
      if (uri === target.uri) return true;
      const current = this.host.sourceVersion?.(uri);
      return current === undefined || current === version;
    });
  }

  private changedSince(
    key: string,
    target: NonNullable<InspectSynthResult>,
    started: SynthPreviewController["gestureStart"],
    revisions?: string,
  ) {
    if (started) {
      const base = this.shownBase(this.state?.target ?? target);
      const moved = started.key !== key || Object.entries(started.base)
        .some(([path, value]) => (JSON.stringify(valueAt(base, path)) ?? "") !== value);
      if (moved) return "The synth changed during the drag. Nothing was written.";
    }
    if (this.staleUris.size || !this.dependenciesCurrent(target) ||
        (revisions !== undefined && this.revisions(target) !== revisions)) {
      return "The script changed while you were editing. Nothing was written.";
    }
    return undefined;
  }

  draftValues(values: SynthDraftValues, begin?: boolean) {
    ++this.auditions;
    ++this.unshownAuditions;
    const target = this.state?.target;
    if (!target?.synth || target.diagnostic) return;
    const key = targetKey(target);
    const dragging = this.draftRecord?.key === key && !this.draftRecord.committed;
    if (!this.gestureStart || (begin ?? (!dragging || this.gestureStart.key !== key))) {
      const base = this.shownBase(target);
      this.gestureStart = {
        key,
        base: Object.fromEntries(Object.keys(values).map((path) => [path, JSON.stringify(valueAt(base, path)) ?? ""])),
      };
    }
    const previous = this.draftRecord?.key === key ? this.draftRecord : undefined;
    const synth = applySynthValues(target.synth, target.inherited, { ...this.pendingValues(key, target), ...values });
    const render = ++this.draftRenders;
    this.draftRecord = {
      key, values, synth, audio: previous?.audio, audioFor: previous?.audioFor, committed: false, render, version: target.version,
    };
    this.refresh();
    const rate = this.host.sampleRate?.() ?? SAMPLE_RATE;
    void this.host.render(synth as unknown as Synth, rate).then((audio) => {
      if (this.draftRecord?.render !== render || !audio) return;
      this.draftRecord.audio = audio;
      this.draftRecord.audioFor = JSON.stringify(synth);
      this.refresh();
    }, (error) => console.warn("Could not render the synth draft", error));
  }

  cancelDraft() {
    ++this.gestures;
    ++this.auditions;
    ++this.unshownAuditions;
    this.gestureStart = undefined;
    if (!this.draftRecord || this.draftRecord.committed) return;
    this.draftRecord = undefined;
    this.refresh();
  }

  async commit(change: { label: string; operations: SynthOperation[]; values: SynthDraftValues }): Promise<boolean> {
    const target = this.state?.target;
    if (!target?.synth || target.diagnostic || !this.host.edit || !this.host.apply) return false;
    const key = targetKey(target);
    const started = this.gestureStart;
    this.gestureStart = undefined;
    const gesture = ++this.gestures;
    ++this.unshownAuditions;
    const current = () => gesture === this.gestures && this.state != null && targetKey(this.state.target) === key;
    const refuse = (message: string) => {
      if (!current()) return false;
      if (this.draftRecord && !this.draftRecord.committed) this.draftRecord = undefined;
      if (this.state) this.show({ ...this.state, message });
      return false;
    };
    const before = this.changedSince(key, target, started);
    if (before) return refuse(before);
    const revisions = this.revisions(target);
    let planned: SynthEditResult;
    try {
      planned = await this.host.edit({
        uri: target.uri,
        version: target.version,
        line: target.range.start.line,
        name: target.name,
        operations: change.operations,
      });
    } catch (error) {
      console.warn("Could not plan the synth edit", error);
      planned = { refused: "Could not edit the script." };
    }
    if (!current()) return false;
    if ("refused" in planned) return refuse(planned.refused);
    const during = this.changedSince(key, target, started, revisions);
    if (during) return refuse(during);
    if (!planned.edits.length) {
      if (this.draftRecord && !this.draftRecord.committed) this.draftRecord = undefined;
      this.refresh();
      return false;
    }
    this.applying = target.uri;
    let applied: { applied: boolean; version?: number };
    try {
      applied = await this.host.apply({
        label: change.label,
        textDocument: { uri: target.uri, version: target.version },
        edits: planned.edits,
      });
    } catch (error) {
      console.warn("Could not apply the synth edit", error);
      applied = { applied: false };
    } finally {
      if (this.applying === target.uri) this.applying = undefined;
    }
    if (!applied.applied) return refuse("The script changed before the edit could be applied.");
    this.ownEdit = { uri: target.uri, version: applied.version, generation: this.host.sourceGeneration?.(target.uri) };
    if (applied.version != null && this.noticedVersion(target.uri) > applied.version) {
      if (this.draftRecord?.key === key) this.draftRecord = undefined;
      this.refresh();
      return true;
    }
    const removedGroup = change.operations.length === 1 && change.operations[0]!.kind === "reset" &&
      change.operations[0]!.path.length === 1 ? change.operations[0]!.path[0] : undefined;
    this.removed = removedGroup ? {
      key,
      version: applied.version,
      group: removedGroup,
      values: Object.fromEntries(Object.entries(target.fields ?? {})
        .filter(([path, source]) => path.startsWith(`${removedGroup}.`) && source.kind === "literal" && !path.endsWith(".on"))
        .map(([path, source]) => [path, source.value])),
    } : undefined;
    const synth = applySynthValues(target.synth, target.inherited, change.values);
    const previous = this.draftRecord?.key === key ? this.draftRecord : undefined;
    const reuse = previous?.audioFor === JSON.stringify(synth) ? previous.audio : undefined;
    this.draftRecord = {
      key, values: change.values, synth, audio: reuse, audioFor: reuse ? previous?.audioFor : undefined, committed: true,
      render: ++this.draftRenders, version: target.version,
    };
    this.refresh();
    if (current()) void this.auditionDraft(key, synth, reuse);
    return true;
  }

  restorable(group: string): SynthDraftValues | undefined {
    const target = this.state?.target;
    const removed = this.removed;
    if (!target || !removed || removed.group !== group || removed.key !== targetKey(target)) return undefined;
    if (removed.version != null && target.version !== removed.version) return undefined;
    return removed.values;
  }

  auditionField({ uri, line, path, value, version }: { uri: string; line: number; path: string; value: number; version: number }) {
    const target = this.state?.target;
    ++this.gestures;
    this.gestureStart = undefined;
    const generation = this.host.sourceGeneration?.(uri);
    const shown = target != null && target.uri === uri && line >= target.range.start.line && line <= target.range.end.line;
    if (!shown) {
      this.cancelDraft();
      if (version < this.noticedVersion(uri)) return;
      this.ownEdit = { uri, version, generation };
      void this.auditionUnshown({ uri, line, version, generation });
      return;
    }
    if (!target.synth || target.diagnostic || [...this.staleUris].some((stale) => stale !== uri) ||
        version < Math.max(target.version, this.noticedVersion(uri))) {
      this.cancelDraft();
      return;
    }
    this.ownEdit = { uri, version, generation };
    const key = targetKey(target);
    const values = { ...this.pendingValues(key, target), [path]: value };
    const synth = applySynthValues(target.synth, target.inherited, values);
    const previous = this.draftRecord?.key === key ? this.draftRecord : undefined;
    const reuse = previous?.audioFor === JSON.stringify(synth) ? previous.audio : undefined;
    this.draftRecord = {
      key, values, synth, audio: reuse, audioFor: reuse ? previous?.audioFor : undefined, committed: true,
      render: ++this.draftRenders, version: version - 1,
    };
    this.refresh();
    void this.auditionDraft(key, synth, reuse);
  }

  private async auditionUnshown(edit: { uri: string; line: number; version: number; generation?: number }) {
    const sequence = ++this.unshownAuditions;
    const unchanged = () => this.host.eligible() &&
      this.host.sourceGeneration?.(edit.uri) === edit.generation &&
      (this.host.sourceVersion?.(edit.uri) ?? edit.version) === edit.version &&
      this.noticedVersion(edit.uri) <= edit.version;
    const valid = () => sequence === this.unshownAuditions && unchanged();
    for (let attempt = 0; attempt < 5; attempt++) {
      let result: SynthLookupResult;
      try {
        result = await this.host.lookup({ uri: edit.uri, line: edit.line });
      } catch (error) {
        console.warn("Could not resolve the edited synth", edit, error);
        return;
      }
      if (!valid() || result === null) return;
      const found = result && "compileUri" in result ? result.target : result;
      if (found && (found.uri !== edit.uri || found.version > edit.version || found.diagnostic)) return;
      if (found?.synth && found.version === edit.version) {
        const shown = await this.shownAudio(targetId(found));
        if (!valid()) return;
        const playing = this.start(found.synth, shown, unchanged);
        this.unshownPlayback = true;
        await playing;
        return;
      }
      await new Promise<void>((wake) => {
        const waiter = () => {
          this.noticeWaiters.delete(waiter);
          wake();
        };
        this.noticeWaiters.add(waiter);
      });
      if (!valid()) return;
    }
  }

  private wakeWaiters() {
    for (const wake of [...this.noticeWaiters]) wake();
  }

  programCompiled() {
    this.wakeWaiters();
  }

  private async shownAudio(target: string) {
    if (this.prepared?.target === target) return this.prepared.audio;
    if (this.waveform?.target !== target) return undefined;
    try {
      return await this.waveform.promise;
    } catch {
      return undefined;
    }
  }

  draftField({ uri, line, path, value }: { uri: string; line: number; path: string; value: number | null }) {
    const target = this.state?.target;
    if (value == null || !target || target.uri !== uri || line < target.range.start.line || line > target.range.end.line) {
      this.cancelDraft();
      return;
    }
    this.draftValues({ [path]: value });
  }

  private async auditionDraft(key: string, synth: Record<string, unknown>, audio?: RenderSynthResult) {
    const draft = this.draftRecord;
    const sequence = ++this.auditions;
    const current = () => sequence === this.auditions && this.state != null && targetKey(this.state.target) === key;
    const rate = this.host.sampleRate?.() ?? SAMPLE_RATE;
    let rendered = audio;
    if (!rendered) {
      try {
        rendered = await this.host.render(synth as unknown as Synth, rate);
      } catch (error) {
        console.warn("Could not render the synth edit", error);
        return;
      }
      if (draft && this.draftRecord === draft && rendered) {
        draft.audio = rendered;
        draft.audioFor = JSON.stringify(synth);
        this.refresh();
      }
    }
    if (!rendered || !current()) return;
    await this.start(synth, rendered);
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
    this.wakeWaiters();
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
    const request = ++this.request;
    if (!point || !this.host.eligible()) {
      this.cancelAudio();
      this.replacingTarget = false;
      this.prepared = undefined;
      this.show(null);
      return false;
    }
    this.replacingTarget = true;
    if (previous?.target.uri !== point.uri ||
        point.line < previous.target.range.start.line ||
        point.line > previous.target.range.end.line) {
      this.cancelAudio(true);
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
      this.staleUris.clear();
      this.show({
        target,
        explicit,
        muted: !this.playInspectorAudio,
        message: target.diagnostic ?? target.hint,
        audio,
      });
      this.wakeWaiters();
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
      const promise = this.host.render(synth, sampleRate);
      this.waveform = { target, promise };
      const audio = await promise;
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
    if (uri && version != null) {
      this.noticed.set(uri, { generation: this.host.sourceGeneration?.(uri), version: Math.max(version, this.noticedVersion(uri)) });
    }
    if (uri) this.wakeWaiters();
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
    if (!this.ownChange(uri, version)) {
      this.cancelAudio(!uri);
      if (uri) this.staleUris.add(uri);
    }
    if (this.state) this.show({ ...this.state, audio: undefined, message: undefined });
    return false;
  }

  private ownChange(uri: string | undefined, version: number | undefined) {
    if (!uri) return false;
    if (this.applying === uri) return true;
    const own = this.ownEdit;
    if (!own || own.uri !== uri || own.generation !== this.host.sourceGeneration?.(uri)) return false;
    if (own.version == null || version == null) {
      this.ownEdit = undefined;
      return true;
    }
    return version <= own.version;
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
      this.cancelAudio(true);
      this.show(null);
    } else {
      this.invalidate();
    }
  }

  remove(uri: string) {
    this.noticed.delete(uri);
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

  cancelAudio = (retarget = false) => {
    if (retarget && this.unshownPlayback) return;
    this.unshownPlayback = false;
    ++this.audition;
    ++this.auditions;
    if (!retarget) ++this.unshownAuditions;
    const source = this.source;
    this.source = undefined;
    if (source) {
      source.stop();
      source.disconnect();
    }
  };

  play = async () => {
    const state = this.state;
    const draft = this.draftRecord;
    if (!state?.target.synth) return;
    if (draft) {
      await this.start(draft.synth, draft.audio);
      return;
    }
    if (state.audio) await this.start(state.target.synth, state.audio);
  };

  private async start(synth: Record<string, unknown>, prepared?: RenderSynthResult, still: () => boolean = () => true) {
    const state = this.state;
    if (!this.playInspectorAudio || !this.host.eligible()) return;
    this.cancelAudio();
    const audition = this.audition;
    const current = () => audition === this.audition && this.host.eligible() && still();
    try {
      const context = await this.host.context();
      if (!current() || !context) return;
      if (context.state !== "running") {
        if (this.state) this.show({ ...this.state, message: "Press Play again to enable audio" });
        await context.resume().catch((error) => {
          if (current()) console.warn("Could not activate audio for the selected synth", state?.target, error);
        });
      }
      if (!current() || context.state !== "running") return;
      let audio = prepared;
      if (!audio || (context.sampleRate && context.sampleRate !== audio.sampleRate)) {
        audio = state && synth === state.target.synth
          ? await this.render(synth as unknown as Synth, context.sampleRate, targetId(state.target), current)
          : await this.host.render(synth as unknown as Synth, context.sampleRate);
        if (!audio || !current()) return;
      }
      const buffer = context.createBuffer(1, audio.samples.length, audio.sampleRate);
      buffer.copyToChannel(audio.samples, 0);
      const source = context.createBufferSource();
      const gain = context.createGain();
      gain.gain.value = Number(synth["volume"] ?? 1);
      source.buffer = buffer;
      source.onended = () => {
        if (this.source === source) {
          this.source = undefined;
          this.unshownPlayback = false;
        }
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
        console.warn("Could not play the selected synth", state?.target, error);
        this.show({ ...this.state, message: "Audition unavailable" });
      }
    }
  }
}
