import type { ProgramAddress } from "../../src/compiler/types/ProgramAddress";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { createStoryVm, type StoryVm } from "../../src/program/storyVm/StoryVm";
import type {
  Beat,
  CallRecord,
  Choice,
  DeclarationDiagnostic,
  Diagnostic,
  Host,
  Menu,
  SavedFrame,
  SaveValue,
  SkippedValue,
  SnapshotId,
  Standing,
  StartTarget,
  Stop,
  Value,
} from "../../src/vm";
import type {
  BeatRecord,
  CallRecordFields,
  ChoiceRecord,
  DeclarationDiagnosticRecord,
  DiagnosticRecord,
  Files,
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
import { fromPlain, fromPlainLiteral, toPlain, toPlainLiteral } from "./plainValues";

export interface UpdateFacts {
  readonly initializersChanged: boolean;
}

export interface CaseSource {
  readonly loaded: ProgramRoot;
  positionOf(address: ProgramAddress): Position;
  update(step: number, edit: string): UpdateFacts;
}

export const CORPUS_HOST: Host = {
  log: () => {},
  unixTime: () => 1_779_148_800,
  clock: () => 0,
  localOffset: () => 0,
  progress: () => {},
};

export class CasePlayer {
  protected _vm: StoryVm | null = null;
  protected _played = 0;
  protected readonly _saveNames = new Set<string>();
  protected readonly _saves = new Map<string, string>();
  protected readonly _snapshots = new Map<string, SnapshotId>();
  protected readonly _snapshotNames = new Map<SnapshotId, string>();
  protected readonly _formNames = new Set<string>();
  protected readonly _snapshotStepNames = new Set<string>();
  protected readonly _forms = new Map<string, string>();

  constructor(
    protected readonly _program: CaseSource,
    protected readonly _stored: Files = new Map(),
  ) {}

  play(step: Step): StepRecord {
    this._played += 1;
    switch (step.op) {
      case "createVm":
        return this.createVm(step);
      case "setProgram":
        return this.setProgram(step);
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
      case "global":
        return this.global(step);
      case "setGlobal":
        return this.setGlobal(step);
      case "toSave":
        return this.toSave(step);
      case "loadSave":
        return this.loadSave(step);
      case "capture":
        this.proposeSnapshots(step.as);
        return { op: "capture", snapshot: this.named(this.vm.capture(step.kind), step.as) };
      case "captureBeat":
        this.proposeSnapshots(step.as);
        return { op: "captureBeat", snapshot: this.named(this.vm.captureBeat(step.kind), step.as) };
      case "restore":
        return this.restore(step);
      case "releaseSnapshot":
        this.vm.releaseSnapshot(this.snapshotNamed(step.snapshot));
        return { op: "releaseSnapshot" };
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
    }
  }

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
    return this._vm?.counts.ambientReads ?? 0;
  }

  protected get vm(): StoryVm {
    if (!this._vm) {
      throw new Error("A case's first step is createVm, and this one plays another step first.");
    }
    return this._vm;
  }

  protected createVm(step: StepOf<"createVm">): RecordOf<"createVm"> {
    if (this._vm) {
      throw new Error("A case creates its VM once, in its first step.");
    }
    const created = createStoryVm(this._program.loaded, CORPUS_HOST, step.options ?? {});
    this._vm = created.vm;
    return { op: "createVm", ok: true, diagnostics: this.declared(created.diagnostics) };
  }

  protected setProgram(step: StepOf<"setProgram">): RecordOf<"setProgram"> {
    const vm = this.vm;
    const facts = this._program.update(this._played, step.edit);
    const set = vm.setProgramRoot(this._program.loaded, facts);
    return {
      op: "setProgram",
      ok: true,
      declarations: set.declarations,
      diagnostics: this.declared(set.diagnostics),
    };
  }

  protected start(step: StepOf<"start">): RecordOf<"start"> {
    const preset = step.preset && { seed: step.preset.seed, values: step.preset.values.map(this.change) };
    const started = this.vm.start(startTargetOf(step.target), preset);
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

  protected run(step: StepOf<"run">): RecordOf<"run"> {
    const result = this.vm.run(step.options);
    return {
      op: "run",
      stop: this.stop(result.stop),
      standing: this.standing(result.standing),
      ...this.callFields(result),
    };
  }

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

  protected toSave(step: StepOf<"toSave">): RecordOf<"toSave"> {
    if (this._saveNames.has(step.as) || this._stored.has(step.as)) {
      throw new Error(`Two saves of the case take the name ${step.as}.`);
    }
    this._saveNames.add(step.as);
    const saved = this.vm.toSave(step.gameVersion);
    if (!saved.ok) {
      return { op: "toSave", ok: false, failure: saved.failure };
    }
    this._saves.set(step.as, saved.save);
    return { op: "toSave", ok: true };
  }

  protected loadSave(step: StepOf<"loadSave">): RecordOf<"loadSave"> {
    const loaded = this.vm.loadSave(this.saveNamed(step.save));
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
      conditions: record.conditions.map(({ site, value }) => ({ site: this.position(site), value })),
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
      site: this.position(menu.site),
      caption: menu.caption && beatRecordOf(menu.caption),
      choices: menu.choices.map(
        (choice: Choice): ChoiceRecord => ({
          index: choice.index,
          address: this.position(choice.address),
          runs: runsRecordOf(choice.runs),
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
      case "stepLimit":
      case "depthLimit":
        return { kind: stop.kind };
      default:
        throw new Error(`The corpus format has no record for a ${stop.kind} stop.`);
    }
  }
}

const runsRecordOf = (runs: Beat["runs"]): readonly Plain[] => runs.map((run) => toPlain(run as unknown as Value));

const beatRecordOf = (beat: Beat): BeatRecord => ({
  runs: runsRecordOf(beat.runs),
  tags: [...beat.tags],
  display: beat.display.map(toPlain),
});

const startTargetOf = (target: StartTargetStep): StartTarget =>
  target.kind === "beginning"
    ? target
    : { kind: "flow", name: target.name, args: (target.args ?? []).map(fromPlainLiteral) };
