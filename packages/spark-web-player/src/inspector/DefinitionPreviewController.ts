import {
  advanceUnboundDefinitionPoint,
  type ApplyDefinitionEditParams,
  type AuditionDefinitionParams,
  type DefinitionAuditionOutcome,
  type DefinitionPreviewPoint,
} from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import type { DefinitionEdit } from "@impower/sparkdown/src/compiler/classes/messages/EditDefinitionMessage";
import type { DefinitionLookupResult, DefinitionTarget } from "@impower/sparkdown/src/compiler/classes/messages/InspectDefinitionMessage";
import type { DefinitionEditResult } from "@impower/sparkdown/src/compiler/utils/definitionFieldSources";
import type { SparkdownDocumentContentChangeEvent } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { applyDefinitionValues, removedValues, valueAt, type DefinitionChange, type DraftValues } from "./fieldOperations";

const LANDING_TIMEOUT_MS = 15_000;

const AUDITION_WAIT_MS = 2_000;

let commandSequence = 0;

type DefinitionOwner = Pick<DefinitionTarget, "uri" | "name" | "parent">;

const ownerOf = ({ uri, name, parent }: DefinitionOwner): DefinitionOwner => ({ uri, name, parent });

const sameOwner = (a: DefinitionOwner, b: DefinitionOwner) => a.uri === b.uri && a.name === b.name && (a.parent ?? null) === (b.parent ?? null);

export const targetId = ({ uri, version, projectRevision, name, range }: DefinitionTarget) =>
  JSON.stringify([uri, version, projectRevision, name, range.start.line, range.start.character]);

export interface DefinitionDraft {
  values: DraftValues;
  value: Record<string, unknown>;
  committed: boolean;
  stale?: boolean;
}

export interface DefinitionCommitView<T extends DefinitionTarget> {
  value: Record<string, unknown>;
  target: T;
}

export type DefinitionCommit<V = DefinitionCommitView<DefinitionTarget>> =
  | DefinitionChange
  | ((view: V) => DefinitionChange | string | undefined);

export interface DefinitionPreviewState<T extends DefinitionTarget = DefinitionTarget, D = DefinitionDraft> {
  target: T;
  message?: string;
  explicit: boolean;
  draft?: D;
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

const lineOf = ({ uri, line, sourceVersion }: DefinitionPreviewPoint): DefinitionPreviewPoint =>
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

const targetKey = ({ uri, name, parent, range }: DefinitionTarget) =>
  JSON.stringify([uri, name, parent ?? null, range.start.line]);

export type DefinitionDeclarationIdentity = Pick<DefinitionTarget, "uri" | "name" | "declarationId">;

export const sameDefinitionDeclaration = (a: DefinitionDeclarationIdentity, b: DefinitionDeclarationIdentity) =>
  a.uri === b.uri && (a.declarationId != null && b.declarationId != null
    ? a.declarationId === b.declarationId
    : a.name === b.name);

export interface DraftRecord<T extends DefinitionTarget, P> {
  values: DraftValues;
  value: Record<string, unknown>;
  prepared?: P;
  committed: boolean;
  key: string;
  render: number;
  version: number;
  target: T;
}

export type DefinitionSelectionResult = boolean | { compileUri: string; showing: boolean; point: DefinitionPreviewPoint } | undefined;

export type DefinitionCommandState = "pending" | "admitted" | "rejected" | "retired";

export interface DefinitionCommandView {
  readonly point: Readonly<DefinitionPreviewPoint>;
  readonly generation?: number;
  readonly verified: boolean;
  readonly state: DefinitionCommandState;
  readonly attempt: number;
  readonly parked?: "window" | "source";
  readonly interrupted: boolean;
}

interface DefinitionCommand extends DefinitionCommandView {
  point: DefinitionPreviewPoint;
  state: DefinitionCommandState;
  attempt: number;
  parked?: "window" | "source";
  interrupted: boolean;
  progress: Promise<void>;
  wake: () => void;
  readonly sequence: number;
  readonly admit?: DefinitionAdmit;
  readonly settle: (result: DefinitionSelectionResult) => void;
}

export type DefinitionAdmit = (point: DefinitionPreviewPoint, sequence?: number) => void;

export interface DefinitionPreviewHost<T extends DefinitionTarget, S> {
  lookup(point: DefinitionPreviewPoint): Promise<DefinitionLookupResult<T>>;
  sourceVersion?(uri: string): number | undefined;
  sourceGeneration?(uri: string): number | undefined;
  eligible(): boolean;
  resume?(point: DefinitionPreviewPoint, explicit: boolean): void;
  change(state: S | null): void;
  edit?(params: DefinitionEdit): Promise<DefinitionEditResult>;
  apply?(params: ApplyDefinitionEditParams): Promise<{ applied: boolean; version?: number }>;
}

export class DefinitionPreviewController<
  T extends DefinitionTarget = DefinitionTarget,
  S extends DefinitionPreviewState<T, unknown> = DefinitionPreviewState<T>,
  P = never,
  V = DefinitionCommitView<T>,
> {
  protected request = 0;
  protected state: S | null = null;
  private point?: DefinitionPreviewPoint;
  private explicit = false;
  private explicitTarget?: Pick<T, "name" | "parent">;
  private readonly pendingCommands: DefinitionCommand[] = [];
  private readonly admitting = new Set<DefinitionCommand>();
  private readonly compiledRevisions = new Map<string, { generation?: number; version: number }>();
  private shownGeneration?: number;
  private interrupted = false;
  private replacingTarget = false;

  protected draftRecord?: DraftRecord<T, P>;
  private draftRenders = 0;
  private removed?: { key: string; version?: number; group: string; values: DraftValues };
  private gestureStart?: { key: string; base: Record<string, string> };
  private editedPoint?: DefinitionPreviewPoint;
  private commits: Promise<unknown> = Promise.resolve();
  private landing?: { owner: DefinitionOwner; version: number };
  private landed: (() => boolean)[] = [];
  private sessions = 0;

  constructor(
    protected readonly host: DefinitionPreviewHost<T, S>,
    protected readonly valueOf: (target: T) => Record<string, unknown> | undefined,
  ) {}

  protected commitView(value: Record<string, unknown>, target: T): V {
    return { value, target } as V;
  }

  protected get unavailableMessage() {
    return "Preview unavailable";
  }

  protected stateFor(state: DefinitionPreviewState<T, unknown>): S {
    return state as S;
  }

  protected cleared(state: S): S {
    return { ...state, message: undefined };
  }

  protected afterShown(_state: S, _request: number, _current: () => boolean) {}

  protected outputReady(_state: S) {
    return true;
  }

  protected draftReady(_draft: DraftRecord<T, P>) {
    return true;
  }

  protected draftView(draft: DraftRecord<T, P>, stale: boolean): unknown {
    return { values: draft.values, value: draft.value, committed: draft.committed, stale };
  }

  protected prepareDraft(_draft: DraftRecord<T, P>) {}

  protected supersedeOutput() {}

  protected cancelOutput(_retarget: boolean) {}

  protected forgetOutput() {}

  protected preparing(_request: number) {
    return false;
  }

  protected outputInvalidated(_uri?: string, _version?: number) {}

  protected outputStale(_uri?: string) {}

  protected outputRemoved(_uri: string) {}

  protected settling(): Promise<unknown> | undefined {
    return undefined;
  }

  protected landedEdit(_edit: { uri: string; line: number; version: number }) {}

  protected auditionAt(_params: Omit<AuditionDefinitionParams, "type">): Promise<DefinitionAuditionOutcome> {
    return Promise.resolve("rejected");
  }

  setAudio(_enabled: boolean) {}

  private covers(point: DefinitionPreviewPoint) {
    const target = this.state?.target;
    if (!target || target.uri !== point.uri) return false;
    const version = this.host.sourceVersion?.(point.uri);
    if (version != null && version !== target.version) return true;
    return point.line >= target.range.start.line && point.line <= target.range.end.line;
  }

  protected show(state: S | null) {
    if (!state) ++this.sessions;
    this.state = state;
    const draft = this.draftRecord;
    if (draft && (!state || draft.key !== targetKey(state.target) ||
        (draft.committed && (state.target.version > draft.version || (state.target !== draft.target && !this.matchesSource(draft.target) && this.matchesSource(state.target))) &&
          this.outputReady(state)))) {
      this.draftRecord = undefined;
    }
    const held = this.draftRecord;
    if (state && this.valueOf(state.target) && held && !held.committed && state.target !== held.target && this.matchesSource(state.target) &&
        (!this.matchesSource(held.target) || targetId(state.target) !== targetId(held.target))) {
      this.renderDraft(held.key, held.values, state.target);
    }
    const current = this.draftRecord;
    this.host.change(state && current && this.valueOf(state.target)
      ? { ...state, draft: this.draftView(current, !this.playable(current)) }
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
            (target.version < landing.version || (!this.valueOf(target) && !target.diagnostic))) return false;
        this.landing = undefined;
        if (timer) clearTimeout(timer);
        const output = this.settling();
        if (!output) {
          finish(true);
        } else {
          heard = setTimeout(() => finish(true), AUDITION_WAIT_MS);
          void output.then(() => finish(true), () => finish(true));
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

  protected refresh() {
    this.show(this.state);
  }

  get draft(): DraftRecord<T, P> | undefined {
    return this.draftRecord;
  }

  private shownBase(target: T) {
    const draft = this.draftRecord;
    return draft?.committed && draft.key === targetKey(target) ? draft.value : this.valueOf(target);
  }

  private pendingValues(key: string, target: T): DraftValues {
    const draft = this.draftRecord;
    return draft?.committed && draft.key === key && target.version <= draft.version ? draft.values : {};
  }

  private revisions(target: T) {
    return Object.keys(target.scripts ?? {}).filter((uri) => uri !== target.uri)
      .map((uri) => `${uri} ${this.host.sourceGeneration?.(uri)} ${this.host.sourceVersion?.(uri)}`).join("\n");
  }

  private dependenciesCurrent(target: T) {
    return Object.entries(target.scripts ?? {}).every(([uri, version]) => {
      if (uri === target.uri) return true;
      return !this.host.sourceVersion || this.host.sourceVersion(uri) === version;
    });
  }

  private changedSince(
    key: string,
    target: T,
    started: DefinitionPreviewController<T, S, P, V>["gestureStart"],
    revisions?: string,
  ) {
    if (started) {
      const base = this.shownBase(this.state?.target ?? target);
      const moved = started.key !== key || Object.entries(started.base)
        .some(([path, value]) => (JSON.stringify(valueAt(base, path)) ?? "") !== value);
      if (moved) return `The ${this.noun} changed during the drag. Nothing was written.`;
    }
    if (!this.dependenciesCurrent(target) || (revisions !== undefined && this.revisions(target) !== revisions)) {
      return "The script changed while you were editing. Nothing was written.";
    }
    return undefined;
  }

  protected get noun() {
    return "definition";
  }

  beginGesture(paths: readonly string[]) {
    this.supersedeOutput();
    const target = this.state?.target;
    if (!target || !this.valueOf(target) || target.diagnostic) {
      this.gestureStart = undefined;
      return;
    }
    const base = this.shownBase(target);
    this.gestureStart = {
      key: targetKey(target),
      base: Object.fromEntries(paths.map((path) => [path, JSON.stringify(valueAt(base, path)) ?? ""])),
    };
  }

  draftValues(values: DraftValues, begin?: boolean) {
    this.supersedeOutput();
    const target = this.state?.target;
    if (!target || !this.valueOf(target) || target.diagnostic) return;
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

  protected matchesSource(target: T) {
    const sourceVersion = this.host.sourceVersion;
    if (!sourceVersion) return true;
    const own = sourceVersion(target.uri);
    return (own == null || own === target.version) && this.dependenciesCurrent(target);
  }

  protected playable(draft: DraftRecord<T, P>) {
    return this.matchesSource(draft.target) && (draft.committed || this.draftReady(draft));
  }

  private renderDraft(key: string, values: DraftValues, target: T) {
    const previous = this.draftRecord?.key === key ? this.draftRecord : undefined;
    const value = applyDefinitionValues(this.valueOf(target)!, target.inherited, { ...this.pendingValues(key, target), ...values });
    const render = ++this.draftRenders;
    this.draftRecord = {
      key, values, value, prepared: previous?.target === target ? previous.prepared : undefined, committed: false, render,
      version: target.version, target,
    };
    if (!this.matchesSource(target)) return;
    this.prepareDraft(this.draftRecord);
  }

  cancelDraft() {
    this.supersedeOutput();
    this.gestureStart = undefined;
    if (!this.draftRecord || this.draftRecord.committed) return;
    this.draftRecord = undefined;
    this.refresh();
  }

  commit(change: DefinitionCommit<V>): Promise<boolean> {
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
    commit: DefinitionCommit<V>,
    owner: DefinitionOwner | undefined,
    session: number,
    started: DefinitionPreviewController<T, S, P, V>["gestureStart"],
    { ready, waited }: { ready: boolean; waited: boolean },
  ): Promise<boolean> {
    const target = this.state?.target;
    if (!owner || session !== this.sessions || !target || !sameOwner(target, owner)) return false;
    const unwritten = (message: string) => {
      if (this.state) this.show({ ...this.state, message });
      return false;
    };
    if (!ready) return unwritten("The previous edit has not finished compiling, so this edit was not written.");
    const resolved = this.valueOf(target);
    if (!resolved || target.diagnostic) {
      return waited ? unwritten(`${target.diagnostic ?? `The ${this.noun} could not be read.`} This edit was not written.`) : false;
    }
    if (!this.host.edit || !this.host.apply) return false;
    const key = targetKey(target);
    const draft = this.draftRecord;
    const base = draft?.committed && draft.key === key && target.version <= draft.version ? draft.value : resolved;
    const change = typeof commit === "function" ? commit(this.commitView(base, target)) : commit;
    if (typeof change === "string") return unwritten(change);
    if (!change) return false;
    this.supersedeOutput();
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
    let planned: DefinitionEditResult;
    try {
      planned = await this.host.edit({
        uri: target.uri,
        version: target.version,
        line: target.range.start.line,
        name: target.name,
        operations: change.operations,
      });
    } catch (error) {
      console.warn(`Could not plan the ${this.noun} edit`, error);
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
      console.warn(`Could not apply the ${this.noun} edit`, error);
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
    const value = applyDefinitionValues(resolved, target.inherited, change.values);
    const previous = this.draftRecord?.key === key ? this.draftRecord : undefined;
    this.draftRecord = {
      key, values: change.values, value, prepared: previous?.target === target ? previous.prepared : undefined, committed: true,
      render: ++this.draftRenders, version: target.version, target,
    };
    this.refresh();
    const version = applied.version ?? this.host.sourceVersion?.(target.uri);
    if (current() && version != null) this.landedEdit({ uri: target.uri, line: target.range.start.line, version });
    return true;
  }

  restorable(group: string): DraftValues | undefined {
    const target = this.state?.target;
    const removed = this.removed;
    if (!target || !removed || removed.group !== group || removed.key !== targetKey(target)) return undefined;
    if (removed.version != null && target.version !== removed.version) return undefined;
    return removed.values;
  }

  auditionField({ uri, line, version }: Omit<AuditionDefinitionParams, "type">): Promise<DefinitionAuditionOutcome> {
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

  get commands(): readonly DefinitionCommandView[] {
    return this.pendingCommands;
  }

  get explicitSelections() {
    const points = this.pendingCommands.map(({ point }) => point);
    if (this.explicit && this.point) points.unshift(this.point);
    return points;
  }

  async select(point: DefinitionPreviewPoint | undefined, explicit = false, admit?: DefinitionAdmit): Promise<DefinitionSelectionResult> {
    if (explicit && point && point !== this.point) {
      if (!this.host.eligible()) return;
      return new Promise<DefinitionSelectionResult>((settle) => {
        const known = this.host.sourceVersion?.(point.uri);
        const ahead = point.sourceVersion != null && known != null && point.sourceVersion > known;
        const command: DefinitionCommand = {
          point,
          sequence: ++commandSequence,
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

  private replaced(command: DefinitionCommand) {
    return command.generation !== this.host.sourceGeneration?.(command.point.uri);
  }

  private compiledAt(command: DefinitionCommand) {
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

  private touch(command: DefinitionCommand) {
    const wake = command.wake;
    command.progress = new Promise((resolve) => { command.wake = resolve; });
    wake();
  }

  private attempt(command: DefinitionCommand) {
    void this.lookUp(command);
    this.touch(command);
  }

  private async lookUp(command: DefinitionCommand) {
    const attempt = ++command.attempt;
    command.parked = undefined;
    let result: DefinitionLookupResult<T>;
    let failed = false;
    try {
      result = await this.host.lookup(command.point);
    } catch (error) {
      failed = true;
      if (command.state === "pending" && command.attempt === attempt) {
        console.warn(`Could not resolve the selected ${this.noun}`, command.point, error);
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
      const admit = command.admit;
      command.settle(await this.display(command.point, true, result, admit && ((admitted) => admit(admitted, command.sequence))));
    } finally {
      this.admitting.delete(command);
      this.touch(command);
    }
  }

  private end(command: DefinitionCommand, state: "rejected" | "retired") {
    const index = this.pendingCommands.indexOf(command);
    if (index >= 0) this.pendingCommands.splice(index, 1);
    command.state = state;
    command.settle(undefined);
    this.touch(command);
  }

  private retireCommands() {
    for (const command of [...this.pendingCommands]) this.end(command, "retired");
  }

  retireCommandsBefore(sequence: number) {
    for (const command of [...this.pendingCommands]) {
      if (command.sequence < sequence) this.end(command, "retired");
    }
  }

  supersede() {
    ++this.request;
    this.replacingTarget = false;
    this.interrupted = false;
  }

  release() {
    ++this.request;
    this.point = undefined;
    this.explicit = false;
    this.explicitTarget = undefined;
    this.replacingTarget = false;
    this.interrupted = false;
    this.forgetOutput();
    this.cancelOutput(false);
    if (this.state) this.show(null);
  }

  private async display(
    point: DefinitionPreviewPoint | undefined,
    explicit: boolean,
    admitted: DefinitionLookupResult<T>,
    admit?: DefinitionAdmit,
    retarget = false,
  ): Promise<DefinitionSelectionResult> {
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
      this.cancelOutput(retarget && this.host.eligible());
      this.replacingTarget = false;
      this.forgetOutput();
      this.show(null);
      return false;
    }
    this.replacingTarget = true;
    if (!previous || !this.covers(point)) {
      this.cancelOutput(true);
      this.show(null);
    } else {
      this.show({ ...this.cleared(previous), explicit });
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
          this.forgetOutput();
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
      if (!target || (unresolved && !(this.state && sameDefinitionDeclaration(this.state.target, target))) ||
          (!unresolved && held && (target.name !== held.name || target.parent !== held.parent))) {
        if (explicit) {
          this.point = undefined;
          this.explicit = false;
          this.explicitTarget = undefined;
        }
        this.forgetOutput();
        this.show(null);
        return false;
      }
      if (explicit) {
        if (!unresolved) this.explicitTarget = { name: target.name, parent: target.parent } as Pick<T, "name" | "parent">;
        this.shownGeneration = generation;
      }
      const shown = this.stateFor({
        target,
        explicit,
        message: target.diagnostic ?? target.hint,
        line: point.line,
        character: point.character,
        edited: this.editedPoint?.uri === point.uri && this.editedPoint.line === point.line,
      });
      this.show(shown);
      this.afterShown(shown, request, current);
      return compile ? { compileUri: compile.compileUri, showing: true, point } : true;
    } catch (error) {
      if (!current()) return;
      console.warn(`Could not resolve the selected ${this.noun}`, point, error);
      this.replacingTarget = false;
      this.show(this.state ? { ...this.state, message: this.unavailableMessage } : null);
      return this.showing;
    }
  }

  invalidate(uri?: string, changes?: readonly SparkdownDocumentContentChangeEvent[], version?: number) {
    this.outputInvalidated(uri, version);
    if (changes && version != null) {
      for (const command of [...this.pendingCommands]) {
        if (command.point.uri !== uri) continue;
        const next = command.verified && !this.replaced(command) ? advanceUnboundDefinitionPoint(command.point, version, changes) : undefined;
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
        const next = advanceUnboundDefinitionPoint(point, version, changes);
        if (!next) {
          ++this.request;
          this.point = undefined;
          this.explicit = false;
          this.replacingTarget = false;
          this.forgetOutput();
          this.cancelOutput(false);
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
    if (uri && this.point?.uri !== uri &&
        (this.replacingTarget || !scripts || !Object.hasOwn(scripts, uri))) {
      if (this.draftRecord) this.refresh();
      return false;
    }
    ++this.request;
    this.outputStale(uri);
    if (this.state) this.show(this.cleared(this.state));
    return false;
  }

  move(point: DefinitionPreviewPoint, edited = false) {
    this.retireCommands();
    this.point = point;
    const stayed = this.editedPoint?.uri === point.uri && this.editedPoint.line === point.line;
    this.editedPoint = edited || stayed ? point : undefined;
    this.explicit = false;
    this.explicitTarget = undefined;
    if (!this.state || !this.covers(point)) {
      this.replacingTarget ||= this.showing;
      ++this.request;
      this.cancelOutput(true);
      this.show(null);
    } else {
      this.invalidate();
    }
  }

  remove(uri: string) {
    this.outputRemoved(uri);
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
    this.cancelOutput(false);
    for (const command of this.pendingCommands) command.interrupted = true;
    if (this.replacingTarget || this.preparing(this.request)) {
      ++this.request;
      this.interrupted = true;
    }
  };

  focus = () => this.refocus(false);

  refocus(othersPending: boolean) {
    for (const command of [...this.pendingCommands]) {
      command.interrupted = false;
      if (command.parked === "window") this.attempt(command);
    }
    const point = this.point;
    if (!this.interrupted || !point) return;
    if (!this.explicit && (this.pendingCommands.length || othersPending)) {
      if (othersPending) {
        this.interrupted = false;
        this.replacingTarget = false;
      }
      return;
    }
    if (this.host.resume) this.host.resume(point, this.explicit);
    else void this.select(point, this.explicit);
  }

  clear() {
    void this.select(undefined);
  }
}
