import type { StoryPart } from "../display/storyParts";
import type { CallStack } from "./CallStack";
import type { ErrorType } from "../compiler/types/Error";
import type { RaisedError } from "./RaisedError";
import type { PushPopType } from "./PushPop";
import type { Simulator } from "./Simulator";
import type { ProgramAddress } from "../compiler/types/programAddress";
import type { AbstractValue, ObjectValue, SymbolRef } from "./Value";
import type { VariablesState } from "./VariablesState";
import type { ProgramSnapshot, ProgramSnapshots } from "./ProgramSnapshots";
import type { ProgramRoot } from "../program/ProgramRoot";
import type { BeatHistory } from "./ProgramStory";
import type { SaveHeader } from "./ProgramSave";
import type { ProgramChoice, ProgramStoryState } from "./ProgramStoryState";

export type StoryErrorHandler = (
  message: string,
  type: ErrorType,
  source?: unknown,
  raised?: RaisedError | null,
) => void;

export interface DebugFrame {
  readonly type: PushPopType;
  readonly symbol: number;
  readonly name: string;
  readonly scope: string;
  readonly address: number;
  readonly element: CallStack.Element;
}

export interface StoryEngine {
  readonly root: ProgramRoot;
  readonly state: ProgramStoryState;
  readonly variablesState: VariablesState;

  readonly canContinue: boolean;
  Continue(): string | null;
  ContinueAsync(): void;
  readonly asyncContinueComplete: boolean;
  CancelAsyncContinue(): void;
  readonly continueShowedSomething: boolean;
  ResetState(): void;
  ResetErrors(): void;
  readonly stateIsPristine: boolean;
  stepCount: number;
  stepLimit: number | null;

  readonly currentText: string;
  readonly currentParts: readonly StoryPart[];
  readonly currentTags: string[];
  readonly currentDisplayInstructions: ObjectValue[];
  readonly currentChoices: ProgramChoice[];
  processEscapes: boolean;
  collapseWhitespace: boolean;

  ChooseChoiceIndex(choiceIdx: number): void;
  ChooseChoice(choice: ProgramChoice): void;
  ChoosePathString(path: string, resetCallstack?: boolean, args?: any[]): void;
  ChooseAddress(address: number, resetCallstack?: boolean): void;

  readonly currentAddress: number;
  readonly previousAddress: number;
  stackAddresses(): number[];
  flowName(flow: number): string;
  debugFrames(threadIndex: number, ranAddress?: number): DebugFrame[] | undefined;

  HasFunction(functionName: string): boolean;
  EvaluateFunction(
    functionName: string,
    args?: any[],
    returnTextOutput?: boolean,
  ): any;
  CallLuauFunction(fnValue: AbstractValue, args: AbstractValue[]): AbstractValue[];
  CallLuauFunctionProtected(
    fnValue: AbstractValue,
    args: AbstractValue[],
  ): {
    ok: boolean;
    values: AbstractValue[];
    errorMessage?: string;
    errorValue?: AbstractValue;
  };

  Error(message: string, useEndLineNumber?: boolean): never;
  ErrorFrom(message: string, cause: unknown): never;
  Warning(message: string): void;
  AddError(message: string, isWarning?: boolean, useEndLineNumber?: boolean): void;
  CallStackTrace(): string;
  CallFrameCount(): number;
  CallFramePath(index: number): string | null;
  CallFrameName(index: number): string | null;
  FunctionLabel(ref: SymbolRef): string;
  onError: StoryErrorHandler | null;
  errorMessageFormatter?: (story: any, message: string) => string;
  errorCalledByBuiltin?: boolean;

  onExecute: ((address: number) => void) | null;
  executedLog: number[] | null;
  beatLog: number[] | null;
  onMakeChoice: ((choice: ProgramChoice) => void) | null;
  onEvaluateCondition: ((value: boolean) => void) | null;

  simulator: Simulator | null;
  pauseBeforeEvaluatingConditions: boolean;
  pausedBeforeCondition: ProgramAddress | null;
  pausedConditionValue: boolean | null;

  keepBeatSnapshots: boolean;
  readonly history: BeatHistory;
  readonly snapshots: ProgramSnapshots;
  capture(keyframe?: boolean): ProgramSnapshot;
  captureBeat(keyframe?: boolean): ProgramSnapshot;
  canRestore(snapshot: ProgramSnapshot, translate?: boolean): boolean;
  restore(snapshot: ProgramSnapshot, translate?: boolean): boolean;
  saveOfSnapshot(snapshot: ProgramSnapshot, gameVersion?: string, withHistory?: boolean, reached?: boolean): string | null;
  toSave(gameVersion?: string): string;
  loadSave(json: string): SaveHeader;
  checkSave(json: string): void;
}
