import type { ProgramAddress } from "../../src/compiler/types/programAddress";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import type {
  Argument,
  Beat,
  Break,
  CallRecord,
  Choice,
  CreateVm,
  DeclarationDiagnostic,
  Deps,
  Diagnostic,
  Host,
  Menu,
  PackedProgram,
  ProgramUpdate,
  RunOptions,
  SavedFrame,
  SaveValue,
  SiteCursor,
  SkippedValue,
  SnapshotId,
  Standing,
  StartTarget,
  Stop,
  Value,
  ValueRef,
  VariableScope,
  Verdict,
  Vm,
  WatchedCapture,
} from "../../src/vm";
import type {
  ArgumentStep,
  BeatRecord,
  BreakRecord,
  DepsRecord,
  SiteCursorRecord,
  ValueRefRecord,
  VariableScopeStep,
  VerdictStep,
  CallRecordFields,
  ChoiceRecord,
  DeclarationDiagnosticRecord,
  DiagnosticRecord,
  Files,
  LoggedLine,
  MenuRecord,
  Plain,
  Position,
  RecordOf,
  SavedFrameRecord,
  SaveValueChange,
  SkippedValueRecord,
  StandingRecord,
  StartTargetStep,
  Step,
  StepOf,
  StepRecord,
  StopRecord,
} from "./caseFormat";
import { canonicalParts } from "../../src/display/storyParts";
import { createVmUnderTest } from "../vmUnderTest";
import { fromPlain, fromPlainLiteral, toPlain, toPlainLiteral } from "./plainValues";
import { visitKeysOf } from "./programAddresses";

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface CaseSource {
  readonly loaded: ProgramRoot;
  readonly packed: PackedProgram;
  positionOf(address: ProgramAddress): Position;
  firstAddressAt(position: Position): ProgramAddress | undefined;
  update(step: number, edit: string): ProgramUpdate;
}

export const CORPUS_HOST: Host = {
  log: () => {},
  unixTime: () => 1_779_148_800,
  clock: () => 0,
  localOffset: () => 0,
  toggleConsole: () => {},
  progress: () => {},
};

const LOGGING_STEPS: ReadonlySet<Step["op"]> = new Set(["run", "call", "callTracked", "textTracked"]);

export class CasePlayer {
  protected _vm: Vm | null = null;
  protected _host: Host | null = null;
  protected _played = 0;
  protected _logged: LoggedLine[] = [];
  protected readonly _saveNames = new Set<string>();
  protected readonly _saves = new Map<string, string>();
  protected readonly _watched = new Map<string, readonly WatchedCapture[]>();
  protected readonly _snapshots = new Map<string, SnapshotId>();
  protected readonly _snapshotNames = new Map<SnapshotId, string>();
  protected readonly _formNames = new Set<string>();
  protected readonly _snapshotStepNames = new Set<string>();
  protected readonly _forms = new Map<string, string>();
  protected readonly _decisions = new Map<Position, ProgramAddress>();
  protected _threads: number[] | null = null;
  protected readonly _refStems = new Set<string>();
  protected readonly _refNames = new Map<string, string>();
  protected readonly _refs = new Map<string, { readonly kind: "table" | "function"; readonly id: number }>();
  protected readonly _digestStepNames = new Set<string>();
  protected readonly _digests = new Map<string, string>();
  protected readonly _changes = new Map<string, Deps>();

  constructor(
    protected readonly _program: CaseSource,
    protected readonly _stored: Files = new Map(),
    protected readonly _createVm: CreateVm = createVmUnderTest,
  ) {}

  play(step: Step): StepRecord {
    this._logged = [];
    const record = this.perform(step);
    return LOGGING_STEPS.has(step.op) && this._logged.length > 0
      ? { ...record, logged: this._logged }
      : record;
  }

  protected perform(step: Step): StepRecord {
    this._played += 1;
    switch (step.op) {
      case "createVm":
        return this.createVm(step);
      case "setProgram":
        return this.setProgram(step);
      case "sibling":
        return this.sibling();
      case "reset":
        return { op: "reset", diagnostics: this.declared(this.vm.reset(step.seed).diagnostics) };
      case "reseed": {
        const reseeded = this.vm.reseed(step.seed);
        return reseeded.ok ? { op: "reseed", ok: true } : { op: "reseed", ok: false, failure: reseeded.failure };
      }
      case "start":
        return this.start(step);
      case "run":
        return this.run(step);
      case "choose":
        return this.choose(step);
      case "call":
        return this.call(step);
      case "standing":
        return { op: "standing", ...this.standing(this.vm.standing()) };
      case "stack":
        return { op: "stack", stack: this.vm.stack().map(this.position) };
      case "end":
        this.vm.end();
        return { op: "end" };
      case "global":
        return this.global(step);
      case "setGlobal":
        return this.setGlobal(step);
      case "defineOf":
        return this.defineOf(step);
      case "toSave":
        return this.toSave(step);
      case "toSaveAt":
        return this.toSaveAt(step);
      case "canSaveAt":
        return { op: "canSaveAt", savable: this.vm.canSaveAt(this.snapshotNamed(step.snapshot)) };
      case "loadSave":
        return this.loadSave(step);
      case "capture":
        this.proposeSnapshots(step.as);
        return { op: "capture", snapshot: this.named(this.vm.capture(step.kind), step.as) };
      case "captureBeat":
        this.proposeSnapshots(step.as);
        return { op: "captureBeat", snapshot: this.named(this.vm.captureBeat(step.kind), step.as) };
      case "canRestore":
        return { op: "canRestore", restorable: this.vm.canRestore(this.snapshotNamed(step.snapshot), step.placement) };
      case "restore":
        return this.restore(step);
      case "loadSnapshot":
        return this.loadSnapshot(step);
      case "releaseSnapshot":
        this.vm.releaseSnapshot(this.snapshotNamed(step.snapshot));
        return { op: "releaseSnapshot" };
      case "snapshotNeeds":
        return this.snapshotNeeds(step);
      case "snapshotsSize":
        return {
          op: "snapshotsSize",
          measured: this.vm.snapshotsSize(step.snapshots.map((name) => this.snapshotNamed(name))) !== null,
        };
      case "history":
        this.proposeSnapshots(step.as);
        return this.history(step);
      case "saveValues":
        return this.saveValues();
      case "applySaveValues":
        return this.applySaveValues(step);
      case "loadSaveValues":
        return this.loadSaveValues(step);
      case "savedKey":
        return this.savedKey(step);
      case "placeSavedKey":
        return { op: "placeSavedKey", key: this.vm.placeSavedKey(this.formNamed(step.form)) };
      case "setWatches":
        this.vm.setWatches(step.watches.map(({ scope, name }) => ({ scope, name })));
        return { op: "setWatches" };
      case "threads":
        return this.threads();
      case "frames":
        return this.frames(step);
      case "variables":
        return this.variables(step);
      case "setVariable":
        return this.setVariable(step);
      case "setEntry":
        return this.setEntry(step);
      case "setDecisions":
        this.vm.setDecisions(step.verdicts.map(this.verdict));
        return { op: "setDecisions" };
      case "extendDecisions":
        this.vm.extendDecisions(step.verdicts.map(this.verdict));
        return { op: "extendDecisions" };
      case "decisionCursors":
        return this.decisionCursors();
      case "snapshotDigest":
        return this.snapshotDigest(step);
      case "trackWrites":
        this.vm.trackWrites(step.tracking);
        return { op: "trackWrites" };
      case "takeWriteSummary":
        return this.takeWriteSummary();
      case "trackChanges":
        this.vm.trackChanges(step.tracking);
        return { op: "trackChanges" };
      case "callTracked":
        return this.callTracked(step);
      case "textTracked":
        return this.textTracked(step);
      case "takeChanges":
        return this.takeChanges(step);
      case "restoreChanges":
        this.vm.restoreChanges(this.changesNamed(step.changes));
        return { op: "restoreChanges" };
    }
  }

  protected threads(): RecordOf<"threads"> {
    const threads = this.vm.threads();
    this._threads = threads.map(({ id }) => id);
    return { op: "threads", threads: threads.map(({ current }) => ({ current })) };
  }

  protected threadAt(index: number): number {
    if (this._threads === null) {
      throw new Error("A step names a thread by its place in the threads an earlier threads step listed, and no threads step came before it.");
    }
    return this._threads[index] ?? -1;
  }

  protected frames(step: StepOf<"frames">): RecordOf<"frames"> {
    const frames = this.vm.frames(this.threadAt(step.thread));
    return {
      op: "frames",
      frames:
        frames &&
        frames.map(({ kind, name, scope, address }) => ({ kind, name, scope, address: this.placed(address) })),
    };
  }

  protected scopeOf(scope: VariableScopeStep): VariableScope {
    return scope.kind === "globals"
      ? scope
      : { kind: "frame", thread: this.threadAt(scope.thread), frame: scope.frame };
  }

  protected variables(step: StepOf<"variables">): RecordOf<"variables"> {
    const name = this.refNamer(step.as);
    const variables = this.vm.variables(this.scopeOf(step.scope));
    return {
      op: "variables",
      variables: variables && variables.map((variable) => ({ name: variable.name, value: name(variable.value) })),
    };
  }

  protected setVariable(step: StepOf<"setVariable">): RecordOf<"setVariable"> {
    const set = this.vm.setVariable(this.scopeOf(step.scope), step.name, fromPlainLiteral(step.value));
    return set.ok ? { op: "setVariable", ok: true } : { op: "setVariable", ok: false, failure: set.failure };
  }

  protected setEntry(step: StepOf<"setEntry">): RecordOf<"setEntry"> {
    const key = fromPlain(step.key);
    if (typeof key !== "string" && typeof key !== "number") {
      throw new Error("A setEntry step names an entry by a key that is neither a number nor a string.");
    }
    const set = this.vm.setEntry(this.refNamed("table", step.table), key, fromPlainLiteral(step.value));
    return set.ok ? { op: "setEntry", ok: true } : { op: "setEntry", ok: false, failure: set.failure };
  }

  protected readonly verdict = (verdict: VerdictStep): Verdict =>
    verdict.kind === "condition"
      ? { kind: "condition", site: this.decisionAt(verdict.site), value: verdict.value }
      : { kind: "choice", site: this.decisionAt(verdict.site), choice: this.decisionAt(verdict.choice) };

  protected decisionAt(position: Position): ProgramAddress {
    const address = this._decisions.get(position);
    if (address === undefined) {
      throw new Error(`A verdict names ${position}, and no earlier record gave that position to a decision site, a menu's site or a choice.`);
    }
    return address;
  }

  protected readonly decision = (address: ProgramAddress): Position => {
    const position = this.position(address);
    this._decisions.set(position, address);
    return position;
  };

  protected decisionCursors(): RecordOf<"decisionCursors"> {
    const { taken, conditions, choices } = this.vm.decisionCursors();
    const cursors = (sites: readonly SiteCursor[]): SiteCursorRecord[] =>
      sites
        .map(({ site, taken: count }) => ({ site: this.decision(site), taken: count }))
        .sort((a, b) => compareText(a.site, b.site) || a.taken - b.taken);
    return { op: "decisionCursors", taken, conditions: cursors(conditions), choices: cursors(choices) };
  }

  protected snapshotDigest(step: StepOf<"snapshotDigest">): RecordOf<"snapshotDigest"> {
    if (this._digestStepNames.has(step.as)) {
      throw new Error(`Two snapshotDigest steps of the case name their digests ${step.as}.`);
    }
    this._digestStepNames.add(step.as);
    const digest = this.vm.snapshotDigest(this.snapshotNamed(step.snapshot));
    if (digest === null) {
      return { op: "snapshotDigest", digest: null };
    }
    const known = this._digests.get(digest);
    if (known !== undefined) {
      return { op: "snapshotDigest", digest: known };
    }
    this._digests.set(digest, step.as);
    return { op: "snapshotDigest", digest: step.as };
  }

  protected takeWriteSummary(): RecordOf<"takeWriteSummary"> {
    const summary = this.vm.takeWriteSummary();
    const keys = visitKeysOf(this._program.loaded);
    return {
      op: "takeWriteSummary",
      ...this.deps({ globals: summary.globals, tables: summary.tables }),
      captures: summary.captures,
      visits: summary.visits.map((count) => {
        const key = keys.get(count);
        if (key === undefined) {
          throw new Error(`The VM counted a visit to counter ${count}, which no save-value key of the program names.`);
        }
        return key;
      }),
      calls: summary.calls,
      random: summary.random,
    };
  }

  protected callTracked(step: StepOf<"callTracked">): RecordOf<"callTracked"> {
    const name = this.refNamer(step.as);
    const called = this.vm.callTracked(step.name, step.args.map(this.argument), { trapped: step.trapped });
    if (called.ok) {
      const reads = this.deps(called.reads);
      return {
        op: "callTracked",
        ok: true,
        values: called.values.map(name),
        reads,
        ...this.callFields(called),
      };
    }
    const failure = called.failure;
    return {
      op: "callTracked",
      ok: false,
      failure:
        failure.kind === "raised"
          ? { kind: "raised", reads: this.deps(failure.reads), ...this.callFields(failure) }
          : failure,
    };
  }

  protected textTracked(step: StepOf<"textTracked">): RecordOf<"textTracked"> {
    const written = this.vm.textTracked(this.argument(step.value));
    if (written.ok) {
      return {
        op: "textTracked",
        ok: true,
        text: written.text,
        reads: this.deps(written.reads),
        ...this.callFields(written),
      };
    }
    const failure = written.failure;
    return {
      op: "textTracked",
      ok: false,
      failure:
        failure.kind === "raised"
          ? { kind: "raised", reads: this.deps(failure.reads), ...this.callFields(failure) }
          : failure,
    };
  }

  protected takeChanges(step: StepOf<"takeChanges">): RecordOf<"takeChanges"> {
    if (this._changes.has(step.as)) {
      throw new Error(`Two takeChanges steps of the case name their sets ${step.as}.`);
    }
    const changes = this.vm.takeChanges();
    this._changes.set(step.as, changes);
    if (step.table !== undefined) {
      const unnamed = changes.tables.filter((table) => !this._refNames.has(`table ${table}`));
      if (unnamed.length !== 1) {
        throw new Error(`The set ${step.as} holds ${unnamed.length} tables that no record named, and ${step.table} names one.`);
      }
      this.nameRef(step.table, "table", unnamed[0]!);
    }
    return { op: "takeChanges", ...this.deps(changes) };
  }

  protected changesNamed(name: string): Deps {
    const changes = this._changes.get(name);
    if (changes === undefined) {
      throw new Error(`No earlier takeChanges step of the case named a set ${name}.`);
    }
    return changes;
  }

  protected deps(deps: Deps): DepsRecord {
    const named = deps.tables.flatMap((table) => {
      const name = this._refNames.get(`table ${table}`);
      return name === undefined ? [] : [name];
    });
    return {
      globals: [...deps.globals].sort(compareText),
      tables: named.sort(compareText),
      otherTables: deps.tables.length - named.length,
    };
  }

  protected refNamer(stem: string): (ref: ValueRef) => ValueRefRecord {
    if (this._refStems.has(stem)) {
      throw new Error(`Two variables or callTracked steps of the case name their tables and functions ${stem}.`);
    }
    this._refStems.add(stem);
    let count = 0;
    const nameOf = (kind: "table" | "function", id: number): string => {
      const key = `${kind} ${id}`;
      const known = this._refNames.get(key);
      if (known !== undefined) {
        return known;
      }
      count += 1;
      const name = `${stem}-${count}`;
      this.nameRef(name, kind, id);
      return name;
    };
    return (ref) =>
      ref.kind === "value"
        ? { kind: "value", value: toPlain(ref.value) }
        : ref.kind === "text"
          ? { kind: "text", text: ref.text.map((part) => toPlain(part as unknown as Value)) }
          : ref.kind === "table"
          ? { kind: "table", table: nameOf("table", ref.table) }
          : { kind: "function", function: nameOf("function", ref.function) };
  }

  protected nameRef(name: string, kind: "table" | "function", id: number): void {
    if (this._refs.has(name)) {
      throw new Error(`Two tables or functions of the case take the name ${name}.`);
    }
    this._refNames.set(`${kind} ${id}`, name);
    this._refs.set(name, { kind, id });
  }

  protected refNamed(kind: "table" | "function", name: string): number {
    const ref = this._refs.get(name);
    if (ref === undefined || ref.kind !== kind) {
      throw new Error(`A step names the ${kind} ${name}, and no earlier record gave a ${kind} that name.`);
    }
    return ref.id;
  }

  protected readonly argument = (argument: ArgumentStep): Argument => {
    if (argument.kind === "value") {
      return { kind: "value", value: fromPlain(argument.value) };
    }
    if (argument.kind === "text") {
      const text = canonicalParts(argument.text.map((part) => fromPlain(part)));
      if (!text) throw new Error("A text argument of the case holds something other than story parts.");
      return { kind: "text", text };
    }
    return argument.kind === "table"
      ? { kind: "table", table: this.refNamed("table", argument.table) }
      : { kind: "function", function: this.refNamed("function", argument.function) };
  };

  saveNamed(name: string): string {
    const save = this._saves.get(name) ?? this._stored.get(name);
    if (save === undefined) {
      throw new Error(`The case stores no save named ${name}, and no earlier step of it wrote one.`);
    }
    return save;
  }

  protected proposeSnapshots(name: string): void {
    if (this._snapshotStepNames.has(name)) {
      throw new Error(`Two capture, captureBeat or history steps of the case name their snapshots ${name}.`);
    }
    this._snapshotStepNames.add(name);
  }

  protected snapshotNamed(name: string): SnapshotId {
    const snapshot = this._snapshots.get(name);
    if (snapshot === undefined) {
      throw new Error(`No earlier record of the case names a snapshot ${name}.`);
    }
    return snapshot;
  }

  protected named(snapshot: SnapshotId, name: string): string {
    const known = this._snapshotNames.get(snapshot);
    if (known !== undefined) {
      return known;
    }
    if (this._snapshots.has(name)) {
      throw new Error(`Two snapshots of the case take the name ${name}.`);
    }
    this._snapshots.set(name, snapshot);
    this._snapshotNames.set(snapshot, name);
    return name;
  }

  protected formNamed(name: string): string {
    const form = this._forms.get(name);
    if (form === undefined) {
      throw new Error(`No earlier savedKey step of the case found a form:<saved form> key named ${name}.`);
    }
    return form;
  }

  protected restore(step: StepOf<"restore">): RecordOf<"restore"> {
    const restored = this.vm.restore(this.snapshotNamed(step.snapshot), step.placement);
    return restored.ok
      ? { op: "restore", ok: true }
      : { op: "restore", ok: false, failure: restored.failure };
  }

  protected loadSnapshot(step: StepOf<"loadSnapshot">): RecordOf<"loadSnapshot"> {
    const loaded = this.vm.loadSnapshot(this.snapshotNamed(step.snapshot));
    return loaded.ok
      ? { op: "loadSnapshot", ok: true }
      : { op: "loadSnapshot", ok: false, failure: loaded.failure };
  }

  protected snapshotNeeds(step: StepOf<"snapshotNeeds">): RecordOf<"snapshotNeeds"> {
    const needs = this.vm.snapshotNeeds(this.snapshotNamed(step.snapshot));
    const named = needs?.flatMap((need) => this._snapshotNames.get(need) ?? []);
    return { op: "snapshotNeeds", needs: named?.sort(compareText) ?? null };
  }

  protected history(step: StepOf<"history">): RecordOf<"history"> {
    return {
      op: "history",
      beats: this.vm.history().map((record, index) => ({
        snapshot: this.named(record.snapshot, `${step.as}-${index + 1}`),
        waited: record.waited,
        rewindFloor: record.rewindFloor,
        decisionsFixed: record.decisionsFixed,
        decisions: record.decisions.map(this.position),
      })),
    };
  }

  protected saveValues(): RecordOf<"saveValues"> {
    const { values, frames } = this.vm.saveValues();
    return {
      op: "saveValues",
      values: values
        .map(({ key, value }) => ({ key, value: toPlainLiteral(value) }))
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
      frames: frames.map(this.frame),
    };
  }

  protected applySaveValues(step: StepOf<"applySaveValues">): RecordOf<"applySaveValues"> {
    const changes = step.changes.map(this.change);
    return {
      op: "applySaveValues",
      skipped: this.skipped(step.changes, changes, this.vm.applySaveValues(changes).skipped),
    };
  }

  protected loadSaveValues(step: StepOf<"loadSaveValues">): RecordOf<"loadSaveValues"> {
    const loaded = this.vm.loadSaveValues(this.saveNamed(step.save));
    return loaded.ok
      ? { op: "loadSaveValues", ok: true }
      : { op: "loadSaveValues", ok: false, failure: loaded.failure };
  }

  protected savedKey(step: StepOf<"savedKey">): RecordOf<"savedKey"> {
    if (this._formNames.has(step.as)) {
      throw new Error(`Two savedKey steps of the case name a form ${step.as}.`);
    }
    this._formNames.add(step.as);
    const form = this.vm.savedKey(step.key);
    if (form !== null) {
      this._forms.set(step.as, form);
    }
    return { op: "savedKey", found: form !== null };
  }

  protected readonly change = (change: SaveValueChange): SaveValue => ({
    key: "form" in change ? this.formNamed(change.form) : change.key,
    value: fromPlainLiteral(change.value),
  });

  protected skipped(
    steps: readonly SaveValueChange[],
    changes: readonly SaveValue[],
    skipped: readonly SkippedValue[],
  ): SkippedValueRecord[] {
    const written = new Map<string, string>();
    steps.forEach((step, index) => {
      const spelling = "form" in step ? `form ${step.form}` : `key ${step.key}`;
      const earlier = written.get(changes[index]!.key);
      if (earlier !== undefined && earlier !== spelling) {
        throw new Error(`A step names one key as both ${earlier} and ${spelling}, and a case names each key of a step one way.`);
      }
      written.set(changes[index]!.key, spelling);
    });
    let from = 0;
    return skipped.map(({ key, reason }) => {
      const index = changes.findIndex((change, at) => at >= from && change.key === key);
      if (index < 0) {
        throw new Error(`The VM skipped a change under ${key}, which the step did not make after the changes it skipped before.`);
      }
      from = index + 1;
      const change = steps[index]!;
      return "form" in change ? { form: change.form, reason } : { key: change.key, reason };
    });
  }

  protected readonly frame = (frame: SavedFrame): SavedFrameRecord => ({
    flow: frame.flow,
    address: this.placed(frame.address),
    scopes: frame.scopes.map((scope) =>
      scope.map((local) =>
        local.value === undefined
          ? { name: local.name }
          : { name: local.name, value: toPlainLiteral(local.value) },
      ),
    ),
    scopeFlows: [...frame.scopeFlows],
    links: frame.links.map(({ name, frame: linked, scope }) => ({ name, frame: linked, scope })),
  });

  get ambientReads(): number {
    return this._vm?.counts().ambientReads ?? 0;
  }

  protected get vm(): Vm {
    if (!this._vm) {
      throw new Error("A case's first step is createVm, and this one plays another step first.");
    }
    return this._vm;
  }

  protected createVm(step: StepOf<"createVm">): RecordOf<"createVm"> {
    if (this._vm) {
      throw new Error("A case creates its VM once, in its first step.");
    }
    const host: Host = {
      ...CORPUS_HOST,
      localOffset: () => step.localOffset ?? 0,
      log: (_level, text, at) => this._logged.push({ text, address: this.placed(at) }),
    };
    const created = this._createVm(this._program.packed, host, step.options);
    if (!created.ok) {
      throw new Error(`The VM declined the case's packed program as ${created.failure.kind}: ${created.failure.message}`);
    }
    this._vm = created.vm;
    this._host = host;
    return { op: "createVm", ok: true, diagnostics: this.declared(created.diagnostics) };
  }

  protected sibling(): RecordOf<"sibling"> {
    const { vm, diagnostics } = this.vm.sibling(this._host!);
    this._vm = vm;
    this._threads = null;
    for (const named of [this._snapshots, this._snapshotNames, this._decisions, this._refNames, this._refs, this._digests, this._changes]) {
      named.clear();
    }
    return { op: "sibling", ok: true, diagnostics: this.declared(diagnostics) };
  }

  protected setProgram(step: StepOf<"setProgram">): RecordOf<"setProgram"> {
    const vm = this.vm;
    const set = vm.setProgram(this._program.update(this._played, step.edit));
    if (!set.ok) {
      throw new Error(`The VM declined the packed update of step ${this._played} as ${set.failure.kind}: ${set.failure.message}`);
    }
    this._decisions.clear();
    return {
      op: "setProgram",
      ok: true,
      declarations: set.declarations,
      diagnostics: this.declared(set.diagnostics),
    };
  }

  protected start(step: StepOf<"start">): RecordOf<"start"> {
    const preset = step.preset && { seed: step.preset.seed, values: step.preset.values.map(this.change) };
    const started = this.vm.start(this.startTarget(step.target), preset);
    if (started.ok) {
      return preset && step.preset
        ? {
            op: "start",
            ok: true,
            diagnostics: this.declared(started.diagnostics),
            skipped: this.skipped(step.preset.values, preset.values, started.skipped),
          }
        : { op: "start", ok: true };
    }
    const failure = started.failure;
    if (failure.kind !== "unknownFlow") {
      throw new Error(`The corpus format has no record for a start refused as ${failure.kind}.`);
    }
    return { op: "start", ok: false, failure };
  }

  protected startTarget(target: StartTargetStep): StartTarget {
    if (target.kind === "beginning") {
      return target;
    }
    const args = target.args?.map(fromPlainLiteral);
    return target.kind === "flow"
      ? { kind: "flow", name: target.name, args: args ?? [] }
      : { kind: "address", address: this.firstAddress(target.address, "A start"), ...(args ? { args } : {}) };
  }

  protected run(step: StepOf<"run">): RecordOf<"run"> {
    const options = step.options;
    const { breakpoints, ...rest } = options ?? {};
    const runOptions: RunOptions = breakpoints ? { ...rest, breakpoints: breakpoints.map(this.breakpoint) } : rest;
    const result = this.vm.run(runOptions);
    return {
      op: "run",
      stop: this.stop(result.stop),
      standing: this.standing(result.standing),
      ...this.callFields(result),
      ...(breakpoints !== undefined || options?.watches === "check" ? { breaks: result.breaks.map(this.break) } : {}),
      ...(options?.recordExecuted
        ? { executed: result.executed.map(this.position), instructionStarts: result.instructionStarts }
        : {}),
      ...(options?.recordBeatAddresses ? { beatAddresses: result.beatAddresses.map(this.position) } : {}),
    };
  }

  protected readonly breakpoint = (position: Position): ProgramAddress => this.firstAddress(position, "A breakpoint");

  protected firstAddress(position: Position, what: string): ProgramAddress {
    const address = this._program.firstAddressAt(position);
    if (address === undefined) {
      throw new Error(`${what} names ${position}, and no instruction of the program has that position.`);
    }
    return address;
  }

  protected readonly break = (hit: Break): BreakRecord =>
    hit.kind === "address" ? { kind: "address", address: this.position(hit.address) } : hit;

  protected choose(step: StepOf<"choose">): RecordOf<"choose"> {
    const chosen = this.vm.choose(step.index);
    return chosen.ok ? { op: "choose", ok: true } : { op: "choose", ok: false, failure: chosen.failure };
  }

  protected call(step: StepOf<"call">): RecordOf<"call"> {
    const called = this.vm.call(step.name, step.args.map(fromPlain));
    if (called.ok) {
      return {
        op: "call",
        ok: true,
        values: called.values.map(toPlain),
        ...this.callFields(called),
      };
    }
    const failure = called.failure;
    return {
      op: "call",
      ok: false,
      failure: failure.kind === "raised" ? { kind: "raised", ...this.callFields(failure) } : failure,
    };
  }

  protected global(step: StepOf<"global">): RecordOf<"global"> {
    const read = this.vm.global(step.name);
    return read.ok
      ? { op: "global", ok: true, value: toPlain(read.value) }
      : { op: "global", ok: false, failure: read.failure };
  }

  protected setGlobal(step: StepOf<"setGlobal">): RecordOf<"setGlobal"> {
    const set = this.vm.setGlobal(step.name, fromPlain(step.value));
    return set.ok ? { op: "setGlobal", ok: true } : { op: "setGlobal", ok: false, failure: set.failure };
  }

  protected defineOf(step: StepOf<"defineOf">): RecordOf<"defineOf"> {
    const read = this.vm.defineOf("path" in step ? step.path : this.refNamed("table", step.table));
    return read.ok
      ? { op: "defineOf", ok: true, type: read.type, name: read.name }
      : { op: "defineOf", ok: false, failure: read.failure };
  }

  protected toSave(step: StepOf<"toSave">): RecordOf<"toSave"> {
    this.proposeSave(step.as);
    const saved = this.vm.toSave(step.gameVersion);
    if (!saved.ok) {
      return { op: "toSave", ok: false, failure: saved.failure };
    }
    this._saves.set(step.as, saved.save);
    this._watched.set(step.as, saved.watched);
    return { op: "toSave", ok: true };
  }

  protected toSaveAt(step: StepOf<"toSaveAt">): RecordOf<"toSaveAt"> {
    this.proposeSave(step.as);
    const saved = this.vm.toSaveAt(this.snapshotNamed(step.snapshot), step.gameVersion, step.history);
    if (!saved.ok) {
      return { op: "toSaveAt", ok: false, failure: saved.failure };
    }
    this._saves.set(step.as, saved.save);
    return { op: "toSaveAt", ok: true };
  }

  protected proposeSave(name: string): void {
    if (this._saveNames.has(name) || this._stored.has(name)) {
      throw new Error(`Two saves of the case take the name ${name}.`);
    }
    this._saveNames.add(name);
  }

  protected loadSave(step: StepOf<"loadSave">): RecordOf<"loadSave"> {
    const watched = step.watched ? { watched: this._watched.get(step.save) ?? [] } : undefined;
    const loaded = this.vm.loadSave(this.saveNamed(step.save), watched);
    if (!loaded.ok) {
      return { op: "loadSave", ok: false, failure: loaded.failure };
    }
    const { beat, beats, exact, warnings, chosen } = loaded.report;
    return {
      op: "loadSave",
      ok: true,
      report: { beat, beats, exact, warnings: [...warnings], chosen },
      chose: loaded.chose ? { ...this.menu(loaded.chose), index: loaded.chose.index } : null,
      diagnostics: loaded.diagnostics.map(this.diagnostic),
    };
  }

  protected readonly position = (address: ProgramAddress): Position =>
    this._program.positionOf(address);

  protected readonly placed = (address: ProgramAddress | null): Position | null =>
    address === null ? null : this.position(address);

  protected readonly diagnostic = (diagnostic: Diagnostic): DiagnosticRecord => ({
    severity: diagnostic.severity,
    message: diagnostic.message,
    address: this.placed(diagnostic.address),
  });

  protected declared(
    diagnostics: readonly DeclarationDiagnostic[],
  ): DeclarationDiagnosticRecord[] {
    return diagnostics.map((diagnostic) => ({
      ...this.diagnostic(diagnostic),
      declaration: this.position(diagnostic.declaration),
      global: diagnostic.global,
    }));
  }

  protected callFields(record: CallRecord): CallRecordFields {
    return {
      diagnostics: record.diagnostics.map(this.diagnostic),
      conditions: record.conditions.map(({ site, value }) => ({ site: this.decision(site), value })),
      draws: record.draws,
      ambientReads: record.ambientReads,
    };
  }

  protected standing(standing: Standing): StandingRecord {
    return {
      status: standing.status,
      untouched: standing.untouched,
      at: this.placed(standing.at),
      previous: this.placed(standing.previous),
      restsAfter: this.placed(standing.restsAfter),
      callDepth: standing.callDepth,
    };
  }

  protected menu(menu: Menu): MenuRecord {
    return {
      site: this.decision(menu.site),
      caption: menu.caption && beatRecordOf(menu.caption),
      choices: menu.choices.map(
        (choice: Choice): ChoiceRecord => ({
          index: choice.index,
          address: this.decision(choice.address),
          parts: partsRecordOf(choice.parts),
          tags: [...choice.tags],
        }),
      ),
    };
  }

  protected stop(stop: Stop): StopRecord {
    switch (stop.kind) {
      case "beat":
        return { kind: "beat", beat: beatRecordOf(stop.beat) };
      case "choices":
        return { kind: "choices", ...this.menu(stop) };
      case "ended":
        return {
          kind: "ended",
          ending: stop.ending,
          last: stop.last && beatRecordOf(stop.last),
          address: this.placed(stop.address),
          tunnelReturn: stop.tunnelReturn,
        };
      case "chose":
        return { kind: "chose", ...this.menu(stop), index: stop.index };
      case "stepLimit":
      case "depthLimit":
      case "breakpoint":
        return { kind: stop.kind };
      case "decision":
        return {
          kind: "decision",
          site: this.decision(stop.site),
          value: stop.value,
          raised: stop.raised.map(this.decision),
        };
      default:
        throw new Error(`The corpus format has no record for a ${stop.kind} stop.`);
    }
  }
}

const partsRecordOf = (runs: Beat["parts"]): readonly Plain[] => runs.map((run) => toPlain(run as unknown as Value));

const beatRecordOf = (beat: Beat): BeatRecord => ({
  parts: partsRecordOf(beat.parts),
  tags: [...beat.tags],
  display: beat.display.map(toPlain),
});
