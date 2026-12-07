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
  Standing,
  StartTarget,
  Stop,
} from "../../src/vm";
import type {
  BeatRecord,
  CallRecordFields,
  ChoiceRecord,
  DeclarationDiagnosticRecord,
  DiagnosticRecord,
  MenuRecord,
  Position,
  RecordOf,
  StandingRecord,
  StartTargetStep,
  Step,
  StepOf,
  StepRecord,
  StopRecord,
} from "./caseFormat";
import { fromPlain, fromPlainLiteral, toPlain } from "./plainValues";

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
  unixTime: () => 0,
  clock: () => 0,
  localOffset: () => 0,
  progress: () => {},
};

export class CasePlayer {
  protected _vm: StoryVm | null = null;
  protected _played = 0;
  protected readonly _saveNames = new Set<string>();
  protected readonly _saves = new Map<string, string>();

  constructor(protected readonly _program: CaseSource) {}

  play(step: Step): StepRecord {
    this._played += 1;
    switch (step.op) {
      case "createVm":
        return this.createVm(step);
      case "setProgram":
        return this.setProgram(step);
      case "reset":
        return { op: "reset", diagnostics: this.declared(this.vm.reset(step.seed).diagnostics) };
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
    }
  }

  saveNamed(name: string): string {
    const save = this._saves.get(name);
    if (save === undefined) {
      throw new Error(`No earlier step of the case wrote a save named ${name}.`);
    }
    return save;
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
    const started = this.vm.start(startTargetOf(step.target));
    if (started.ok) {
      return { op: "start", ok: true };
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
    if (this._saveNames.has(step.as)) {
      throw new Error(`Two steps of the case name a save ${step.as}.`);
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
          text: choice.text,
          styledText: choice.styledText,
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

const beatRecordOf = (beat: Beat): BeatRecord => ({
  text: beat.text,
  styledText: beat.styledText,
  tags: [...beat.tags],
  display: beat.display.map(toPlain),
});

const startTargetOf = (target: StartTargetStep): StartTarget =>
  target.kind === "beginning"
    ? target
    : { kind: "flow", name: target.name, args: (target.args ?? []).map(fromPlainLiteral) };
