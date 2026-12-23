import { plainText, type StoryPart } from "../../src/display/storyParts";
import type { Scalar, Value, VmOptions } from "../../src/vm";
import { callingTestExternals, type TestExternals } from "../engineUnderTest";
import type {
  BeatRecord,
  ChoiceRecord,
  DiagnosticRecord,
  Files,
  RecordOf,
  StandingRecord,
  Step,
  StepOf,
  StepOp,
  StepRecord,
  StopRecord,
} from "./caseFormat";
import { CasePlayer } from "./CasePlayer";
import type { CaseProgram } from "./CaseProgram";
import { fromPlain, isScalar, toPlain, toPlainLiteral } from "./plainValues";

const ERROR = 1;
const WARNING = 2;

export interface GlobalReader {
  $(name: string): unknown;
  [name: string]: unknown;
}

export type StoryErrorHandler = (message: string, type: number) => void;

export class CorpusStory {
  onError: StoryErrorHandler | null = null;

  readonly state = Object.freeze({
    ToJson: (): string => this.save(),
    toJson: (): string => this.save(),
    LoadJson: (save: string): void => this.load(save),
  });

  readonly variablesState: GlobalReader = new Proxy(
    {} as GlobalReader,
    {
      get: (_target, name) => {
        if (name === "$") {
          return (global: string) => this.globalNamed(global);
        }
        return typeof name === "string" ? this.globalNamed(name) : undefined;
      },
      set: (_target, name, value: unknown) => {
        this.setGlobalNamed(String(name), value);
        return true;
      },
    },
  );

  protected _player: CasePlayer | null;
  protected readonly _steps: Step[] = [];
  protected readonly _records: StepRecord[] = [];
  protected readonly _externals: TestExternals = new Map();
  protected readonly _externalResults = new Map<string, unknown[]>();
  protected readonly _externalCalls = new Map<string, unknown[][]>();
  protected readonly _saveNames = new Map<string, string>();
  protected _saves = 0;
  protected _ambientReads = 0;
  protected _status: StandingRecord["status"] | null = null;
  protected _shown: BeatRecord | null = null;
  protected _menu: readonly ChoiceRecord[] | null = [];

  protected _playedOutsideItsTest = false;
  protected _options: VmOptions = {};
  protected readonly _edits = new Map<string, Files>();
  protected readonly _stored = new Map<string, string>();

  constructor(
    program: CaseProgram,
    readonly sources: Files,
    protected readonly _ownerRunning: () => boolean = () => true,
    protected readonly _onEdit: (name: string, files: Files) => void = () => {},
  ) {
    this._player = new CasePlayer(program, this._stored);
    return new Proxy(this, {
      set: (target, property, value, receiver) => {
        if (!(property in target)) {
          throw new Error(
            `A recorded story has no ${String(property)}, so the surface cannot carry what setting it does; drive this test through the internal harness.`,
          );
        }
        return Reflect.set(target, property, value, receiver);
      },
    });
  }

  seal(): void {
    this._player = null;
  }

  protected get player(): CasePlayer {
    if (!this._player) {
      this._playedOutsideItsTest = true;
      throw new Error("A recorded story plays only while the test that made it runs, and that test has finished.");
    }
    return this._player;
  }

  get edits(): ReadonlyMap<string, Files> {
    return this._edits;
  }

  get storedSaves(): Files {
    return this._stored;
  }

  perform<Op extends StepOp>(step: StepOf<Op>): RecordOf<Op> {
    const record = this.play(step);
    this.moved();
    return record;
  }

  edit(files: Files): RecordOf<"setProgram"> {
    const name = `edit-${this._edits.size + 1}`;
    this._edits.set(name, files);
    this._onEdit(name, files);
    return this.perform({ op: "setProgram", edit: name });
  }

  store(name: string, save: string): string {
    if (this._stored.has(name) || this._steps.some((step) => (step.op === "toSave" || step.op === "toSaveAt") && step.as === name)) {
      throw new Error(`The story already stores a save named ${name}, or a toSave or toSaveAt step took that name.`);
    }
    this._stored.set(name, save);
    return name;
  }

  get playedOutsideItsTest(): boolean {
    return this._playedOutsideItsTest;
  }

  get steps(): readonly Step[] {
    return this._steps;
  }

  get records(): readonly StepRecord[] {
    return this._records;
  }

  get externalResults(): ReadonlyMap<string, readonly unknown[]> {
    return this._externalResults;
  }

  get externalCalls(): ReadonlyMap<string, readonly (readonly unknown[])[]> {
    return this._externalCalls;
  }

  get ambientReads(): number {
    return this._ambientReads;
  }

  get canContinue(): boolean {
    const status = this.status();
    return status === "ready" || status === "paused";
  }

  get currentText(): string {
    return this._shown ? plainText(this._shown.parts as unknown as StoryPart[]) : "";
  }

  get currentParts(): readonly StoryPart[] {
    return this._shown ? (this._shown.parts as unknown as StoryPart[]) : [];
  }

  get currentTags(): readonly string[] {
    return this._shown?.tags ?? [];
  }

  get currentErrors(): readonly string[] {
    return [];
  }

  get currentWarnings(): readonly string[] {
    return [];
  }

  get hasError(): boolean {
    return false;
  }

  get hasWarning(): boolean {
    return false;
  }

  get collapseWhitespace(): boolean {
    return this._options.collapseWhitespace ?? true;
  }

  set collapseWhitespace(collapse: boolean) {
    this.setOption("collapseWhitespace", collapse);
  }

  get processEscapes(): boolean {
    return this._options.processEscapes ?? true;
  }

  set processEscapes(process: boolean) {
    this.setOption("processEscapes", process);
  }

  get currentDisplay(): readonly Value[] {
    return (this._shown?.display ?? []).map(fromPlain);
  }

  get currentDisplayInstructions(): readonly DisplayTable[] {
    return this.currentDisplay.map(displayTableOf);
  }

  get continueShowedSomething(): boolean {
    return this.currentText !== "" || this.currentDisplay.length > 0 || this.currentChoices.length > 0;
  }

  get currentChoices(): readonly ShownChoice[] {
    if (this._menu === null) {
      this._menu = [];
      if (this.status() === "choosing") {
        this.ran(this.play({ op: "run" }));
      }
    }
    return this._menu.map((choice) => ({ ...choice, text: plainText(choice.parts as unknown as StoryPart[]) }));
  }

  Continue(): string {
    if (!this.canContinue) {
      throw new Error("Can't continue - should check canContinue before calling Continue");
    }
    const record = this.play({ op: "run" });
    this.ran(record);
    this.report(record.diagnostics);
    return this.currentText;
  }

  ContinueMaximally(): string {
    let text = "";
    while (this.canContinue) {
      text += this.Continue();
    }
    return text;
  }

  ChooseChoiceIndex(index: number): void {
    const record = this.play({ op: "choose", index });
    if (!record.ok) {
      throw new Error("choice out of range");
    }
    this._status = "ready";
    this._shown = null;
    this._menu = [];
  }

  ChoosePathString(name: string, resetCallstack = true, args: readonly unknown[] = []): void {
    if (!resetCallstack) {
      throw new Error("The VM surface starts a flow with an empty call stack, so ChoosePathString cannot keep the stack.");
    }
    const record = this.play({
      op: "start",
      target: { kind: "flow", name, ...(args.length > 0 ? { args: args.map((arg) => toPlainLiteral(this.scalar(arg))) } : {}) },
    });
    if (!record.ok) {
      throw new Error(`The story holds no flow named ${record.failure.name}.`);
    }
    this.moved();
  }

  ResetState(): void {
    const record = this.play({ op: "reset" });
    this.moved();
    this.report(record.diagnostics);
  }

  EvaluateFunction(name: string, args: readonly unknown[] = [], returnTextOutput = false): unknown {
    if (returnTextOutput) {
      throw new Error("The VM surface discards the text a call writes, so EvaluateFunction cannot return it.");
    }
    const record = this.play({ op: "call", name, args: args.map((arg) => toPlain(arg as Value)) });
    if (record.ok) {
      this.report(record.diagnostics);
      return record.values.length > 0 ? fromPlain(record.values[0]!) : null;
    }
    const failure = record.failure;
    if (failure.kind === "raised") {
      this._status = null;
      this.report(failure.diagnostics);
    }
    throw new Error(`The function ${name} could not be called: ${failure.kind}.`);
  }

  BindExternalFunction(name: string, external: (...args: any[]) => unknown): void {
    const results = this._externalResults.get(name) ?? [];
    this._externalResults.set(name, results);
    const calls = this._externalCalls.get(name) ?? [];
    this._externalCalls.set(name, calls);
    this._externals.set(name, (...args) => {
      calls.push([...args]);
      const result = external(...args);
      results.push(result);
      return result;
    });
  }

  protected setOption(name: "collapseWhitespace" | "processEscapes", value: boolean): void {
    if (this._steps.length > 0) {
      throw new Error(`The VM surface takes ${name} when the VM is created, so a recorded story sets it before its first step.`);
    }
    this._options = { ...this._options, [name]: value };
  }

  protected play<Op extends StepOp>(step: StepOf<Op>): RecordOf<Op> {
    if (this._steps.length === 0 && step.op !== "createVm") {
      const created = this.play(
        Object.keys(this._options).length > 0 ? { op: "createVm", options: this._options } : { op: "createVm" },
      );
      this.report(created.diagnostics);
    }
    if (!this._ownerRunning()) {
      this._playedOutsideItsTest = true;
    }
    const player = this.player;
    const before = player.ambientReads;
    const record = callingTestExternals(this._externals, () => player.play(step));
    this._ambientReads += player.ambientReads - before;
    this._steps.push(step);
    this._records.push(record);
    return record as RecordOf<Op>;
  }

  protected status(): StandingRecord["status"] {
    this._status ??= this.play({ op: "standing" }).status;
    return this._status;
  }

  protected ran(record: RecordOf<"run">): void {
    const stop = record.stop;
    this._status = record.standing.status;
    this._shown = shownBy(stop);
    this._menu = stop.kind === "choices" ? stop.choices : [];
  }

  protected moved(): void {
    this._status = null;
    this._shown = null;
    this._menu = null;
  }

  protected report(diagnostics: readonly DiagnosticRecord[]): void {
    if (diagnostics.length === 0) {
      return;
    }
    const onError = this.onError;
    if (!onError) {
      throw new Error(
        `The story raised an error or a warning, and the test gave it no onError handler. The first was: ${diagnostics[0]!.message}`,
      );
    }
    for (const [severity, type] of [
      ["error", ERROR],
      ["warning", WARNING],
    ] as const) {
      for (const diagnostic of diagnostics) {
        if (diagnostic.severity === severity) {
          onError(diagnostic.message, type);
        }
      }
    }
  }

  protected save(): string {
    this._saves += 1;
    const name = `save-${this._saves}`;
    const record = this.play({ op: "toSave", gameVersion: "", as: name });
    if (!record.ok) {
      throw new Error(`The story cannot be saved where it stands: ${record.failure.kind}.`);
    }
    const save = this.player.saveNamed(name);
    this._saveNames.set(save, name);
    return save;
  }

  protected load(save: string): void {
    let name = this._saveNames.get(save);
    if (name === undefined) {
      name = this.store(`stored-${this._stored.size + 1}`, save);
      this._saveNames.set(save, name);
    }
    const record = this.play({ op: "loadSave", save: name });
    if (!record.ok) {
      throw new Error(`The save could not be loaded: ${record.failure.message}`);
    }
    this.moved();
    this.report(record.diagnostics);
  }

  protected globalNamed(name: string): unknown {
    const record = this.play({ op: "global", name });
    return record.ok ? fromPlain(record.value) : null;
  }

  protected setGlobalNamed(name: string, value: unknown): void {
    const record = this.play({ op: "setGlobal", name, value: toPlain(value as Value) });
    if (!record.ok) {
      throw new Error(`The global ${name} could not be set: ${record.failure.kind}.`);
    }
  }

  protected readonly scalar = (value: unknown): Scalar => {
    if (!isScalar(value)) {
      throw new Error("A recorded story starts a flow with nil, boolean, number and string arguments only.");
    }
    return value;
  };
}

export interface ShownChoice extends ChoiceRecord {
  readonly text: string;
}

export interface DisplayTable {
  readonly value: ReadonlyMap<string, { readonly value: Value }>;
}

const displayTableOf = (display: Value): DisplayTable => ({
  value: new Map(
    display !== null && typeof display === "object" && !Array.isArray(display)
      ? Object.entries(display).map(([key, value]) => [key, { value }])
      : [],
  ),
});

const shownBy = (stop: StopRecord): BeatRecord | null => {
  switch (stop.kind) {
    case "beat":
      return stop.beat;
    case "choices":
      return stop.caption;
    case "ended":
      return stop.last;
    default:
      throw new Error(`A run with no limit stopped at a ${stop.kind}.`);
  }
};
