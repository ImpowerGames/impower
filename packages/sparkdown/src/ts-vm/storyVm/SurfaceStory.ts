import type { RaisedError } from "../RaisedError";
import type { InkObject } from "../Object";
import { PushPopType } from "../PushPop";
import { MultiValue, type AbstractValue } from "../Value";
import { Void } from "../Void";
import type { DeclarationDiagnostic, Diagnostic } from "../../vm";
import { addressOf } from "../../program/ProgramChunk";
import type { ProgramSnapshot } from "../ProgramSnapshots";
import { readSave, readSaveValues, type SavedFrameScopes } from "../ProgramSave";
import { ProgramStory } from "../ProgramStory";

interface DeclarationTag {
  readonly declaration: number;
  readonly global: number;
}

const pendingDiagnostics = new WeakMap<SurfaceStory, Diagnostic[]>();

const warningsLogged = new WeakMap<SurfaceStory, number>();

const declarationTags = new WeakMap<RaisedError, DeclarationTag>();

const diagnosticOf = (
  severity: Diagnostic["severity"],
  text: string,
  raised: RaisedError | undefined,
): Diagnostic => {
  const diagnostic: Diagnostic = {
    severity,
    message: raised?.message ?? text,
    address: raised?.address ?? null,
  };
  const tag = raised ? declarationTags.get(raised) : undefined;
  return tag ? ({ ...diagnostic, ...tag } satisfies DeclarationDiagnostic) : diagnostic;
};

const valuesIn = (returned: readonly InkObject[]): InkObject[] =>
  returned
    .flatMap((value) => (value instanceof MultiValue ? value.values : [value]))
    .filter((value) => !(value instanceof Void));

interface Construction {
  readonly seed: number;
  readonly begun: (story: SurfaceStory) => void;
}

let construction: Construction | null = null;

export class SurfaceStory extends ProgramStory {
  static seeded(
    root: ConstructorParameters<typeof ProgramStory>[0],
    options: ConstructorParameters<typeof ProgramStory>[1],
    seed: number,
    begun: (story: SurfaceStory) => void,
  ): SurfaceStory {
    construction = { seed, begun };
    try {
      return new SurfaceStory(root, options);
    } finally {
      construction = null;
    }
  }

  protected override resetState(carried?: Parameters<ProgramStory["resetState"]>[0]): void {
    const constructing = construction;
    construction = null;
    if (constructing) {
      this.resetSeed = constructing.seed;
      constructing.begun(this);
    }
    super.resetState(carried);
  }

  protected _returned: InkObject[] = [];

  override AddError(
    message: string,
    isWarning = false,
    useEndLineNumber = false,
    raisedAddress: number | null = null,
  ): void {
    const declaration = this._declarationRunning;
    const global = this._declarationGlobals;
    const offset = this._declarationOffset;
    super.AddError(message, isWarning, useEndLineNumber, raisedAddress);
    if (declaration === null) {
      return;
    }
    const state = this.state;
    const count = (isWarning ? state.currentWarnings : state.currentErrors)?.length ?? 0;
    const raised = (isWarning ? state.raisedWarnings : state.raisedErrors)[count - 1];
    if (raised) {
      declarationTags.set(raised, { declaration: addressOf(declaration, offset), global });
    }
  }

  protected override reportErrors(): void {
    if (this.onError !== null) {
      super.reportErrors();
      return;
    }
    const state = this.state;
    if (!state.hasError && !state.hasWarning) {
      return;
    }
    let pending = pendingDiagnostics.get(this);
    if (!pending) {
      pending = [];
      pendingDiagnostics.set(this, pending);
    }
    const warnings = state.currentWarnings ?? [];
    const errors = state.currentErrors ?? [];
    warnings.forEach((text, i) => pending.push(diagnosticOf("warning", text, state.raisedWarnings[i])));
    errors.forEach((text, i) => pending.push(diagnosticOf("error", text, state.raisedErrors[i])));
    this.ResetErrors();
  }

  protected override get reportsDeclarationDiagnostics(): boolean {
    return true;
  }

  override warningsSinceLog(): Diagnostic[] {
    const state = this.state;
    const waiting = (pendingDiagnostics.get(this) ?? []).filter(
      (diagnostic) => diagnostic.severity === "warning",
    );
    const texts = state.currentWarnings ?? [];
    const logged = warningsLogged.get(this) ?? 0;
    warningsLogged.set(this, waiting.length + texts.length);
    const warnings = waiting.slice(logged);
    for (let i = Math.max(0, logged - waiting.length); i < texts.length; i += 1) {
      warnings.push(diagnosticOf("warning", texts[i]!, state.raisedWarnings[i]));
    }
    return warnings;
  }

  get diagnosticsWaiting(): number {
    return pendingDiagnostics.get(this)?.length ?? 0;
  }

  takeDiagnostics(): Diagnostic[] {
    this.reportErrors();
    const pending = pendingDiagnostics.get(this) ?? [];
    pendingDiagnostics.delete(this);
    warningsLogged.delete(this);
    return pending;
  }

  takeDeclarationDiagnostics(): DeclarationDiagnostic[] {
    return this.takeDiagnostics().filter(
      (diagnostic): diagnostic is DeclarationDiagnostic => "declaration" in diagnostic,
    );
  }

  protected override completeFunctionEvaluation(): unknown {
    const state = this.state;
    const element = state.callStack.currentElement;
    this._returned =
      element?.type === PushPopType.FunctionEvaluationFromGame
        ? valuesIn(state.evaluationStack.slice(element.evaluationStackHeightWhenPushed))
        : [];
    return super.completeFunctionEvaluation();
  }

  isFunction(name: string): boolean {
    return this.FunctionTargetOf(this.FlowValueNamed(name)) !== null;
  }

  evaluateTrapped(name: string, args: InkObject[]): InkObject[] | null {
    const state = this.state;
    const { previousFlow, previousAddress } = state;
    const beat = this.currentBeat();
    const held = state.beatSnapshot;
    const counting = this.countsMetamethods;
    this.countsMetamethods = false;
    try {
      const { ok, values } = this.CallLuauFunctionProtected(
        this.FlowValueNamed(name)!,
        args as AbstractValue[],
        false,
        Infinity,
      );
      return ok ? valuesIn(values) : null;
    } finally {
      this.countsMetamethods = counting;
      state.previousFlow = previousFlow;
      state.previousAddress = previousAddress;
      state.beatSnapshot = held;
      this._currentBeat = beat;
      this._currentAtStep = this.stepCount;
    }
  }

  betweenInstructions(work: () => void): void {
    const running = this._running;
    this._running = null;
    try {
      work();
    } finally {
      this._running = running;
    }
  }

  takeReturned(): InkObject[] {
    const returned = this._returned;
    this._returned = [];
    return returned;
  }

  override captureBeat(keyframe = false): ProgramSnapshot {
    const held = this.state.beatSnapshot ?? this.stillSnapshot();
    return super.captureBeat(keyframe && held?.keyframe !== held);
  }

  checkLoad(json: string): void {
    const state = this.state;
    const onBeginLoad = state.onBeginLoad;
    state.onBeginLoad = () => {};
    try {
      this.rollingBack(() => readSave(state, json, (symbol) => this.symbolValue(symbol)), false);
    } finally {
      state.onBeginLoad = onBeginLoad;
    }
  }

  override loadSaveValues(json: string): SavedFrameScopes[] {
    return this.rollingBack(
      () => readSaveValues(this.state, json, (symbol) => this.symbolValue(symbol)),
      true,
    );
  }

  protected _holding = false;
  protected _hiddenBase: ProgramSnapshot | null = null;

  beginLine(): void {
    this._holding = true;
    try {
      this.ContinueAsync();
    } finally {
      this._holding = false;
    }
  }

  override Step(): void {
    if (!this._holding) {
      super.Step();
    }
  }

  override capture(keyframe = false): ProgramSnapshot {
    const hidden = this._hiddenBase !== null && this._tracker.base === this._hiddenBase;
    return super.capture(keyframe || hidden);
  }

  protected rollingBack<T>(work: () => T, keepOnSuccess: boolean): T {
    const state = this.state;
    const held = state.beatSnapshot;
    const currentBeat = this._currentBeat;
    const currentAtStep = this._currentAtStep;
    const ending = this._ending;
    const still = this.stillSnapshot();
    const base = still ?? this.capture(true);
    let kept = false;
    try {
      const result = work();
      kept = keepOnSuccess;
      return result;
    } finally {
      if (!kept) {
        this.restoreInPlace(base);
        this._hiddenBase = still ? this._hiddenBase : base;
        state.beatSnapshot = held;
        this._currentBeat = currentBeat;
        this._currentAtStep = currentAtStep;
        this._ending = ending;
      }
    }
  }

  forgetStill(): void {
    this.notMovedSince(null);
  }

  forgetChoice(): void {
    this._chosenAt = null;
  }

  resumeLine(): void {
    this._asyncContinueActive = true;
  }
}
