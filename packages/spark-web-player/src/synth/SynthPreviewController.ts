import {
  advanceUnboundSynthPoint,
  type ApplySynthEditParams,
  type AuditionSynthParams,
  type SynthAuditionOutcome,
  type SynthPreviewPoint,
} from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";
import type { EditSynthParams } from "@impower/sparkdown/src/compiler/classes/messages/EditSynthMessage";
import type { SynthEditResult } from "@impower/sparkdown/src/compiler/utils/synthFieldSources";
import { applySynthValues, removedValues, valueAt, type SynthChange, type SynthDraftValues } from "./synthFieldOperations";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import type { InspectSynthResult, SynthLookupResult } from "@impower/sparkdown/src/compiler/classes/messages/InspectSynthMessage";
import type { SparkdownDocumentContentChangeEvent } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import type { RenderSynthResult } from "../main/workers/messages/RenderSynthMessage";
import { scriptsAt, type SynthAuditionEdit, type SynthAuditionResolution } from "./resolveSynthAudition";

const SAMPLE_RATE = 48_000;

const LANDING_TIMEOUT_MS = 15_000;

const AUDITION_WAIT_MS = 2_000;

type SynthOwner = Pick<NonNullable<InspectSynthResult>, "uri" | "name" | "parent">;

const ownerOf = ({ uri, name, parent }: SynthOwner): SynthOwner => ({ uri, name, parent });

const sameOwner = (a: SynthOwner, b: SynthOwner) => a.uri === b.uri && a.name === b.name && (a.parent ?? null) === (b.parent ?? null);

const targetId = ({ uri, version, projectRevision, name, range }: NonNullable<InspectSynthResult>) =>
  JSON.stringify([uri, version, projectRevision, name, range.start.line, range.start.character]);

export interface SynthDraft {
  values: SynthDraftValues;
  synth: Record<string, unknown>;
  audio?: RenderSynthResult;
  committed: boolean;
  stale?: boolean;
}

interface SynthCommitView {
  synth: Record<string, unknown>;
  target: NonNullable<InspectSynthResult>;
}

export type SynthCommit = SynthChange | ((view: SynthCommitView) => SynthChange | string | undefined);

export interface SynthPreviewState {
  target: NonNullable<InspectSynthResult>;
  audio?: RenderSynthResult;
  message?: string;
  explicit: boolean;
  muted: boolean;
  draft?: SynthDraft;
  line?: number;
  character?: number;
  edited?: boolean;
}

export function positionAfter(
  position: { line: number; character: number },
  changes: readonly SparkdownDocumentContentChangeEvent[],
) {
  let { line, character } = position;
  for (const change of changes) {
    if (!("range" in change)) continue;
    const { start, end } = change.range;
    const before = (at: { line: number; character: number }) =>
      at.line < line || (at.line === line && at.character <= character);
    if (!before(start)) continue;
    const inserted = change.text.split(/\r\n|\r|\n/);
    const last = inserted[inserted.length - 1]!.length;
    const endLine = start.line + inserted.length - 1;
    const endCharacter = inserted.length > 1 ? last : start.character + last;
    if (before(end)) {
      if (end.line === line) character = endCharacter + character - end.character;
      line += endLine - end.line;
    } else {
      line = endLine;
      character = endCharacter;
    }
  }
  return { line, character };
}

const lineOf = ({ uri, line, sourceVersion }: SynthPreviewPoint): SynthPreviewPoint =>
  sourceVersion == null ? { uri, line } : { uri, line, sourceVersion };

export function caretAfter(
  point: { line: number; character?: number },
  changes: readonly SparkdownDocumentContentChangeEvent[],
): { line: number; character?: number } {
  return point.character == null
    ? { line: lineAfter(point.line, changes) }
    : positionAfter({ line: point.line, character: point.character }, changes);
}

export function lineAfter(line: number, changes: readonly SparkdownDocumentContentChangeEvent[]) {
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
  return line;
}

const targetKey = ({ uri, name, parent, range }: NonNullable<InspectSynthResult>) =>
  JSON.stringify([uri, name, parent ?? null, range.start.line]);

export type SynthDeclarationIdentity = Pick<NonNullable<InspectSynthResult>, "uri" | "name" | "declarationId">;

export const sameSynthDeclaration = (a: SynthDeclarationIdentity, b: SynthDeclarationIdentity) =>
  a.uri === b.uri && (a.declarationId != null && b.declarationId != null
    ? a.declarationId === b.declarationId
    : a.name === b.name);

interface DraftRecord extends SynthDraft {
  key: string;
  render: number;
  version: number;
  staleOf?: NonNullable<InspectSynthResult>;
  awaiting?: boolean;
  builtFrom?: NonNullable<InspectSynthResult>;
  staleUntil?: Record<string, number | undefined>;
}

const reflects = (target: NonNullable<InspectSynthResult>, versions: Record<string, number | undefined>) =>
  Object.entries(versions).every(([uri, version]) => {
    if (version == null) return true;
    const seen = uri === target.uri ? target.version : target.scripts?.[uri];
    return seen == null || seen >= version;
  });

const stillStale = (draft: DraftRecord, target: NonNullable<InspectSynthResult>) =>
  draft.staleOf != null && (target === draft.staleOf || !reflects(target, draft.staleUntil ?? {}));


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
  audition?(edit: SynthAuditionEdit): Promise<SynthAuditionResolution>;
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

  private draftRecord?: DraftRecord;
  private draftRenders = 0;
  private auditionRequests = 0;
  private auditioning?: { uri: string; version: number; scripts?: Readonly<Record<string, number>>; playing: boolean; cancel(): void };
  private removed?: { key: string; version?: number; group: string; values: SynthDraftValues };
  private gestureStart?: { key: string; base: Record<string, string> };
  private editedPoint?: SynthPreviewPoint;
  private commits: Promise<unknown> = Promise.resolve();
  private landing?: { owner: SynthOwner; version: number };
  private landed: (() => boolean)[] = [];
  private sessions = 0;
  private lastAudition?: Promise<unknown>;

  constructor(private readonly host: SynthPreviewHost) {}

  private covers(point: SynthPreviewPoint) {
    const target = this.state?.target;
    if (!target || target.uri !== point.uri) return false;
    const version = this.host.sourceVersion?.(point.uri);
    if (version != null && version !== target.version) return true;
    return point.line >= target.range.start.line && point.line <= target.range.end.line;
  }

  private show(state: SynthPreviewState | null) {
    if (!state) ++this.sessions;
    this.state = state;
    const draft = this.draftRecord;
    if (draft && (!state || draft.key !== targetKey(state.target) ||
        (draft.committed && state.target.version > draft.version && (state.audio || !state.target.synth)))) {
      this.draftRecord = undefined;
    }
    const held = this.draftRecord;
    if (state?.target.synth && held && !held.committed && held.builtFrom && state.target !== held.builtFrom &&
        (held.staleOf != null ? !stillStale(held, state.target) : targetId(state.target) !== targetId(held.builtFrom))) {
      this.renderDraft(held.key, held.values, state.target, true);
    }
    const current = this.draftRecord;
    this.host.change(state && current && state.target.synth
      ? { ...state, draft: { values: current.values, synth: current.synth, audio: current.audio, committed: current.committed, stale: current.staleOf != null || current.awaiting === true } }
      : state);
    if (this.landed.length) this.landed = this.landed.filter((settled) => !settled());
  }

  private settle(): Promise<{ ready: boolean; waited: boolean }> {
    return new Promise((resolve) => {
      let done = false;
      let waited = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let heard: ReturnType<typeof setTimeout> | undefined;
      const finish = (ready: boolean) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        if (heard) clearTimeout(heard);
        this.landed = this.landed.filter((waiting) => waiting !== landed);
        if (!ready) this.landing = undefined;
        resolve({ ready, waited });
      };
      const wait = () => {
        timer ??= setTimeout(() => finish(false), LANDING_TIMEOUT_MS);
      };
      const landed = () => {
        const landing = this.landing;
        const target = this.state?.target;
        if (landing && target && sameOwner(target, landing.owner) &&
            (target.version < landing.version || (!target.synth && !target.diagnostic))) return false;
        this.landing = undefined;
        if (timer) clearTimeout(timer);
        const audition = this.lastAudition;
        if (!audition) {
          finish(true);
        } else {
          heard = setTimeout(() => finish(true), AUDITION_WAIT_MS);
          void audition.then(() => finish(true), () => finish(true));
        }
        return true;
      };
      if (!landed()) {
        waited = true;
        wait();
        this.landed.push(landed);
      }
    });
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

  private revisions(target: NonNullable<InspectSynthResult>) {
    return Object.keys(target.scripts ?? {}).filter((uri) => uri !== target.uri)
      .map((uri) => `${uri} ${this.host.sourceGeneration?.(uri)} ${this.host.sourceVersion?.(uri)}`).join("\n");
  }

  private dependenciesCurrent(target: NonNullable<InspectSynthResult>) {
    return Object.entries(target.scripts ?? {}).every(([uri, version]) => {
      if (uri === target.uri) return true;
      return !this.host.sourceVersion || this.host.sourceVersion(uri) === version;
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
    if (!this.dependenciesCurrent(target) || (revisions !== undefined && this.revisions(target) !== revisions)) {
      return "The script changed while you were editing. Nothing was written.";
    }
    return undefined;
  }

  private supersedeAuditions() {
    ++this.auditionRequests;
    const bound = this.auditioning;
    if (bound && !bound.playing) this.auditioning = undefined;
    bound?.cancel();
  }

  beginGesture(paths: readonly string[]) {
    this.supersedeAuditions();
    const target = this.state?.target;
    if (!target?.synth || target.diagnostic) {
      this.gestureStart = undefined;
      return;
    }
    const base = this.shownBase(target);
    this.gestureStart = {
      key: targetKey(target),
      base: Object.fromEntries(paths.map((path) => [path, JSON.stringify(valueAt(base, path)) ?? ""])),
    };
  }

  draftValues(values: SynthDraftValues, begin?: boolean) {
    this.supersedeAuditions();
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
    this.renderDraft(key, values, target);
    this.refresh();
  }

  private renderDraft(key: string, values: SynthDraftValues, target: NonNullable<InspectSynthResult>, rebuilt = false) {
    const previous = this.draftRecord?.key === key ? this.draftRecord : undefined;
    const synth = applySynthValues(target.synth!, target.inherited, { ...this.pendingValues(key, target), ...values });
    const render = ++this.draftRenders;
    const stale = previous != null && stillStale(previous, target);
    const outdated = rebuilt || previous?.staleOf != null || previous?.awaiting === true;
    this.draftRecord = {
      key, values, synth, audio: outdated ? undefined : previous?.audio, committed: false, render, version: target.version,
      staleOf: stale ? previous.staleOf : undefined, staleUntil: stale ? previous.staleUntil : undefined,
      awaiting: outdated && !stale ? true : undefined, builtFrom: target,
    };
    if (stale) return;
    const rate = this.host.sampleRate?.() ?? SAMPLE_RATE;
    void this.host.render(synth as unknown as Synth, rate).then((audio) => {
      if (this.draftRecord?.render !== render || !audio) return;
      this.draftRecord.audio = audio;
      this.draftRecord.awaiting = undefined;
      this.refresh();
    }, (error) => console.warn("Could not render the synth draft", error));
  }

  cancelDraft() {
    this.supersedeAuditions();
    this.gestureStart = undefined;
    if (!this.draftRecord || this.draftRecord.committed) return;
    this.draftRecord = undefined;
    this.refresh();
  }

  commit(change: SynthCommit): Promise<boolean> {
    const shown = this.state?.target;
    const owner = shown ? ownerOf(shown) : undefined;
    const session = this.sessions;
    const started = this.gestureStart;
    this.gestureStart = undefined;
    const queued = this.commits.then(() => this.settle()).then((settled) => this.commitNow(change, owner, session, started, settled));
    this.commits = queued.catch(() => undefined);
    return queued;
  }

  private async commitNow(
    commit: SynthCommit,
    owner: SynthOwner | undefined,
    session: number,
    started: SynthPreviewController["gestureStart"],
    { ready, waited }: { ready: boolean; waited: boolean },
  ): Promise<boolean> {
    const target = this.state?.target;
    if (!owner || session !== this.sessions || !target || !sameOwner(target, owner)) return false;
    const unwritten = (message: string) => {
      if (this.state) this.show({ ...this.state, message });
      return false;
    };
    if (!ready) return unwritten("The previous edit has not finished compiling, so this edit was not written.");
    if (!target.synth || target.diagnostic) {
      return waited ? unwritten(`${target.diagnostic ?? "The synth could not be read."} This edit was not written.`) : false;
    }
    if (!this.host.edit || !this.host.apply) return false;
    const key = targetKey(target);
    const draft = this.draftRecord;
    const base = draft?.committed && draft.key === key && target.version <= draft.version ? draft.synth : target.synth;
    const change = typeof commit === "function" ? commit({ synth: base, target }) : commit;
    if (typeof change === "string") return unwritten(change);
    if (!change) return false;
    this.supersedeAuditions();
    const current = () => session === this.sessions && this.state != null && targetKey(this.state.target) === key;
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
    }
    if (!applied.applied) return refuse("The script changed before the edit could be applied.");
    const landed = applied.version ?? this.host.sourceVersion?.(target.uri);
    if (landed != null && landed > target.version) {
      this.landing = { owner: ownerOf(target), version: landed };
    }
    const removedGroup = change.operations.length === 1 && change.operations[0]!.kind === "reset" &&
      change.operations[0]!.path.length === 1 ? change.operations[0]!.path[0] : undefined;
    this.removed = removedGroup ? {
      key,
      version: applied.version,
      group: removedGroup,
      values: removedValues(target.fields, removedGroup),
    } : undefined;
    const synth = applySynthValues(target.synth, target.inherited, change.values);
    const previous = this.draftRecord?.key === key ? this.draftRecord : undefined;
    this.draftRecord = {
      key, values: change.values, synth, audio: previous?.audio, committed: true,
      render: ++this.draftRenders, version: target.version,
    };
    this.refresh();
    const version = applied.version ?? this.host.sourceVersion?.(target.uri);
    if (current() && version != null) {
      const audition = this.auditionAt({ uri: target.uri, line: target.range.start.line, version });
      this.lastAudition = audition;
      void audition.finally(() => {
        if (this.lastAudition === audition) this.lastAudition = undefined;
      });
    }
    return true;
  }

  restorable(group: string): SynthDraftValues | undefined {
    const target = this.state?.target;
    const removed = this.removed;
    if (!target || !removed || removed.group !== group || removed.key !== targetKey(target)) return undefined;
    if (removed.version != null && target.version !== removed.version) return undefined;
    return removed.values;
  }

  auditionField({ uri, line, version }: AuditionSynthParams): Promise<SynthAuditionOutcome> {
    this.gestureStart = undefined;
    const target = this.state?.target;
    const draft = this.draftRecord;
    if (draft && !draft.committed) {
      const covers = target != null && draft.key === targetKey(target) && target.uri === uri &&
        line >= target.range.start.line && line <= target.range.end.line;
      if (covers) {
        draft.committed = true;
        draft.version = version - 1;
      } else {
        this.draftRecord = undefined;
      }
      this.refresh();
    }
    return this.auditionAt({ uri, line, version });
  }

  async auditionAt({ uri, line, version }: AuditionSynthParams): Promise<SynthAuditionOutcome> {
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

  draftField({ uri, line, path, value }: { uri: string; line: number; path: string; value: number | null }) {
    const target = this.state?.target;
    if (value == null || !target || target.uri !== uri || line < target.range.start.line || line > target.range.end.line) {
      this.cancelDraft();
      return;
    }
    this.draftValues({ [path]: value });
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
    retarget = false,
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
      this.cancelAudio(retarget && this.host.eligible());
      this.replacingTarget = false;
      this.prepared = undefined;
      this.show(null);
      return false;
    }
    this.replacingTarget = true;
    if (!previous || !this.covers(point)) {
      this.cancelAudio(true);
      this.show(null);
    } else {
      this.show({ ...previous, audio: undefined, message: undefined, explicit });
    }
    const current = () => request === this.request && this.host.eligible();
    const generation = admitted === undefined ? this.host.sourceGeneration?.(point.uri) : this.shownGeneration;
    try {
      const result = admitted === undefined ? await this.host.lookup(lineOf(point)) : admitted;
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
      const unresolved = target?.unresolved === true;
      if (!target || (unresolved && !(this.state && sameSynthDeclaration(this.state.target, target))) ||
          (!unresolved && held && (target.name !== held.name || target.parent !== held.parent))) {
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
        if (!unresolved) this.explicitTarget = { name: target.name, parent: target.parent };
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
        line: point.line,
        character: point.character,
        edited: this.editedPoint?.uri === point.uri && this.editedPoint.line === point.line,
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
    const bound = this.auditioning;
    if (bound && uri && (uri === bound.uri ? version !== bound.version : bound.scripts != null && Object.hasOwn(bound.scripts, uri))) {
      this.cancelAudio();
    }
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
        const line = lineAfter(point.line, changes);
        const sourceVersion = point.sourceVersion == null ? undefined : version;
        if (line !== point.line || sourceVersion !== point.sourceVersion) {
          this.point = { uri: point.uri, line, sourceVersion };
        }
      }
    } else if (!this.explicit && point && point.uri === uri && changes) {
      const moved = caretAfter(point, changes);
      if (moved.line !== point.line || moved.character !== point.character) {
        this.point = { ...point, ...moved };
        if (this.state?.line === point.line && this.state.character === point.character && this.state.target.uri === uri) {
          this.state = { ...this.state, ...moved };
        }
      }
    }
    const scripts = this.state?.target.scripts;
    const draft = this.draftRecord;
    if (uri && this.state && draft && !draft.committed &&
        (this.point?.uri === uri || this.state.target.uri === uri || (scripts != null && Object.hasOwn(scripts, uri)))) {
      draft.audio = undefined;
      draft.awaiting = undefined;
      draft.render = ++this.draftRenders;
      draft.staleOf = this.state.target;
      draft.staleUntil = { ...draft.staleUntil, [uri]: version };
    }
    if (uri && this.point?.uri !== uri &&
        (this.replacingTarget || !scripts || !Object.hasOwn(scripts, uri))) {
      if (draft?.staleOf) {
        if (!this.auditioning) this.cancelAudio();
        this.refresh();
      }
      return false;
    }
    ++this.request;
    if (!this.auditioning) this.cancelAudio(!uri);
    if (this.state) this.show({ ...this.state, audio: undefined, message: undefined });
    return false;
  }

  move(point: SynthPreviewPoint, edited = false) {
    this.retireCommands();
    this.point = point;
    const stayed = this.editedPoint?.uri === point.uri && this.editedPoint.line === point.line;
    this.editedPoint = edited || stayed ? point : undefined;
    this.explicit = false;
    this.explicitTarget = undefined;
    if (!this.state || !this.covers(point)) {
      this.replacingTarget ||= this.showing;
      ++this.request;
      this.cancelAudio(true);
      this.show(null);
    } else {
      this.invalidate();
    }
  }

  remove(uri: string) {
    const bound = this.auditioning;
    if (bound && (bound.uri === uri || (bound.scripts != null && Object.hasOwn(bound.scripts, uri)))) this.cancelAudio();
    for (const command of [...this.pendingCommands]) {
      if (command.point.uri === uri && this.replaced(command)) this.end(command, "retired");
    }
    if (this.point?.uri === uri || this.state?.target.uri === uri) {
      void this.display(undefined, false, undefined, undefined, true);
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
    if (retarget && this.auditioning) return;
    const bound = this.auditioning;
    this.auditioning = undefined;
    ++this.auditionRequests;
    bound?.cancel();
    this.stopPlayback();
  };

  private stopPlayback() {
    ++this.audition;
    const source = this.source;
    this.source = undefined;
    if (source) {
      source.stop();
      source.disconnect();
    }
  }

  play = async () => {
    const state = this.state;
    const draft = this.draftRecord;
    if (!state?.target.synth) return;
    this.cancelAudio();
    if (draft) {
      if (!draft.staleOf && !draft.awaiting) await this.start(draft.synth, draft.audio);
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
      source.onended = () => {
        if (this.source === source) this.source = undefined;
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
      this.source = source;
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
