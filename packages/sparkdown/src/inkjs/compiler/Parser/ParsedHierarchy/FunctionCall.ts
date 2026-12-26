import { NATIVE_FUNCTION_ARITIES, isNativeFunction } from "../../../../program/stdlib/nativeFunctions";
import {
  VARIADIC_ARITY,
  builtinMethodNative,
  isStateAwareStdLib,
} from "../../../../program/stdlib/StdLibSignatures";
import { Divert } from "./Divert/Divert";
import { DivertTarget } from "./Divert/DivertTarget";
import { Expression } from "./Expression/Expression";
import { emitLibraryMember, emitMemberRead } from "./Expression/LibraryConstant";
import { Path } from "./Path";
import { Story } from "./Story";
import { VariableReference } from "./Variable/VariableReference";
import { Identifier } from "./Identifier";
import { asOrNull } from "../../../../compiler/types/TypeAssertion";
import { argumentCount } from "../../../../compiler/types/diagnosticTypes";
import type { ProgramEmitter } from "../../../../program/ProgramEmitter";
import {
  CALL_DISCARD,
  CALL_METHOD,
  CALL_OPEN,
  CALL_RECEIVER_LAST,
  COUNT_TURNS,
  COUNT_VISITED,
  ConstValue,
  NATIVE_CALL_ARGS,
  NATIVE_RECEIVER_LAST,
  Op,
} from "../../../../program/ProgramInstructions";
import { COUNT_WITHOUT_TARGET } from "../../../../compiler/story/unsupportedConstructMessage";
import { displayLeavesLineOpen } from "../../../../program/displayCallFlags";
import { resolveChild } from "./Object";

/** ink's LIST builtins other than `LIST_RANGE`, which stay builtin names a
 *  global cannot take. Sparkdown has no list type (#1752), so a call of any of
 *  them, or of `LIST_RANGE`, is the unsupported `list` construct. */
const INK_LIST_BUILTINS: ReadonlySet<string> = new Set([
  "LIST_ALL",
  "LIST_COUNT",
  "LIST_INVERT",
  "LIST_MAX",
  "LIST_MIN",
  "LIST_RANDOM",
  "LIST_VALUE",
]);

export class FunctionCall extends Expression {
  public static readonly IsBuiltIn = (name: string): boolean => {
    if (isNativeFunction(name)) {
      return true;
    }

    return (
      name === "TURNS_SINCE" ||
      name === "READ_COUNT" ||
      INK_LIST_BUILTINS.has(name) ||
      isStateAwareStdLib(name)
    );
  };

  private _proxyDivert: Divert;
  get proxyDivert(): Divert {
    return this._proxyDivert;
  }
  private _divertTargetToCount: DivertTarget | null = null;
  private _variableReferenceToCount: VariableReference | null = null;

  get name(): string {
    return (this._proxyDivert.target as Path).firstComponent || "";
  }

  get args(): Expression[] {
    return this._proxyDivert.args;
  }

  get isTurnsSince(): boolean {
    return this.name === "TURNS_SINCE";
  }

  get isListRange(): boolean {
    return this.name === "LIST_RANGE";
  }

  get isListRandom(): boolean {
    return this.name === "LIST_RANDOM";
  }

  /** Whether the call is of one of ink's LIST builtins. */
  get isListBuiltin(): boolean {
    return this.isListRange || INK_LIST_BUILTINS.has(this.name);
  }

  get isReadCount(): boolean {
    return this.name === "READ_COUNT";
  }

  get isStateAwareStdLib(): boolean {
    return isStateAwareStdLib(this.name);
  }

  /** Whether the call calls a function of the story, or what a variable of
   *  that name holds, rather than a builtin. */
  get isUserCall(): boolean {
    return (
      !this.isTurnsSince &&
      !this.isReadCount &&
      !this.isListBuiltin &&
      !this.isStateAwareStdLib &&
      !isNativeFunction(this.name)
    );
  }

  public shouldPopReturnedValue: boolean = false;

  public builtinPath: readonly string[] | null = null;

  get libraryPath(): readonly string[] | null {
    return this.builtinPath && this.builtinPath.length > 1
      ? this.builtinPath
      : null;
  }

  get authoredName(): string {
    return this.builtinPath?.join(".") ?? this.name;
  }

  public mayReadLocal: boolean = false;

  public isColonCall: boolean = false;

  public countsAnyVisit: boolean = false;

  override get fillsRemainingPlaces(): boolean {
    return true;
  }

  override get yieldsOneValue(): boolean {
    return this.countsAnyVisit && !this._readsScriptValue;
  }

  private _readsScriptValue: boolean = false;

  get readsScriptValue(): boolean {
    return this._readsScriptValue;
  }

  get resolutionKey(): string | null {
    if (this.isUserCall) {
      return this._proxyDivert.callResolutionKey;
    }
    return this._readsScriptValue ? `call:${this.name}:value` : null;
  }

  constructor(functionName: Identifier, args: Expression[]) {
    super();

    this.identifier = functionName;
    this._proxyDivert = new Divert([functionName], args);
    this._proxyDivert.isFunctionCall = true;
    this.AddContent(this._proxyDivert);
  }

  protected retarget(functionName: Identifier): void {
    const at = this.content.indexOf(this._proxyDivert);
    if (at >= 0) {
      this.content.splice(at, 1);
    }
    this.identifier = functionName;
    this._proxyDivert = new Divert([functionName], []);
    this._proxyDivert.isFunctionCall = true;
    this.AddContent(this._proxyDivert);
  }

  override get typeName(): string {
    return "FunctionCall";
  }

  // `PrepareIntoContainer` runs again on every recompile, and the
  // incremental pipeline carries parsed nodes forward by identity, so
  // anything preparation adds to `this.content` must be added at most
  // once. The counted argument is the same parsed node every pass.
  //
  // Paired with the proxy-divert splice at the end of
  // `PrepareIntoContainer`: with only one of the two guards in place
  // `content` either grows by one entry per pass or empties entirely.
  private AddContentOnce(subContent: DivertTarget | VariableReference): void {
    if (this.content.includes(subContent)) {
      // Already added by an earlier pass. Still re-assert the parent
      // link, which is `AddContent`'s other effect.
      subContent.parent = this;
      return;
    }

    this.AddContent(subContent);
  }

  /** The call's preparation: the branch by the call's name, with its
   *  diagnostics, the target a read
   *  count or turns since counts taken into the call's content, the
   *  arguments prepared, and the proxy divert prepared for a call of a
   *  function and taken out of the content for any other call. */
  public override PrepareIntoContainer(): void {
    let usingProxyDivert: boolean = false;

    if (this.isTurnsSince || this.isReadCount) {
      this.TakeCountTarget();
      for (const arg of this.args) {
        arg.PrepareIntoContainer();
      }
    } else if (this.isListRange) {
      this.CheckListFunctionArity();
      for (let ii = 0; ii < this.args.length; ii += 1) {
        this.args[ii]!.PrepareIntoContainer();
      }
    } else if (this.isListRandom) {
      this.CheckListFunctionArity();
      this.args[0]!.PrepareIntoContainer();
    } else if (this.isListBuiltin) {
      for (const arg of this.args) {
        arg.PrepareIntoContainer();
      }
    } else if (this.isStateAwareStdLib) {
      for (const arg of this.args) {
        arg.PrepareIntoContainer();
      }
    } else if (isNativeFunction(this.name)) {
      // The check of its number of arguments waits for resolution
      // (`ResolveWith`), which knows the story's assignments.
      for (let ii = 0; ii < this.args.length; ii += 1) {
        this.args[ii]!.PrepareIntoContainer();
      }
    } else {
      this._proxyDivert.prepare();
      usingProxyDivert = true;
    }

    if (!usingProxyDivert) {
      const proxyIndex = this.content.indexOf(this._proxyDivert);
      if (proxyIndex >= 0) {
        this.content.splice(proxyIndex, 1);
      }
    }
  }

  protected TakeCountTarget(): void {
    const divertTarget = asOrNull(this.args[0], DivertTarget);
    const variableDivertTarget = asOrNull(this.args[0], VariableReference);

    if (this.args.length !== 1) {
      return;
    }
    if (divertTarget) {
      this._divertTargetToCount = divertTarget;
      this.AddContentOnce(divertTarget);
    } else if (variableDivertTarget) {
      this._variableReferenceToCount = variableDivertTarget;
      this.AddContentOnce(variableDivertTarget);
    }
  }

  /** The check of a LIST_RANGE's or a LIST_RANDOM's number of arguments,
   *  which preparation makes. */
  protected CheckListFunctionArity(): void {
    if (this.isListRange && this.args.length !== 3) {
      this.Error(
        "LIST_RANGE should take 3 parameters - a list, a min and a max",
      );
    } else if (this.isListRandom && this.args.length !== 1) {
      this.Error("LIST_RANDOM should take 1 parameter - a list");
    }
  }

  /** The check of a native call's number of arguments, which resolution
   *  makes. */
  protected CheckNativeArity(
    arity: number,
    story: Story,
  ): void {
    // Variadic natives (currently the `__method_*` builtin-method
    // family) validate arity at runtime inside the method impl, so
    // skip the compile-time assertion for those. A namespace member
    // (`math.abs`) whose namespace the story assigns globally
    // (`math = { abs = ... }`) calls the replacement's member when the
    // replacement holds one (`callNativeFunction`), and Luau types the
    // namespace from the assignment, so no arity of the native's
    // describes the call (I-1375).
    if (
      arity !== VARIADIC_ARITY &&
      arity !== this.args.length &&
      !this.namespaceAssigned(story)
    ) {
      let msg = `${this.name} should take ${arity} parameter`;
      if (arity > 1) {
        msg += "s";
      }
      msg += `, got ${this.args.length}`;
      // Demoted from error → warning so Luau patterns that
      // deliberately call a native with the wrong arity to trigger
      // a trappable runtime error (e.g. `pcall(function() return
      // math.abs() end)` to verify the runtime "missing argument"
      // path) compile cleanly. The runtime still validates arity
      // and throws "Unexpected number of parameters" — which pcall
      // catches as a regular Luau error. Calls outside pcall fail
      // at runtime with the same error message, matching what Luau
      // does.
      this.Error(msg, this, true, this, argumentCount(this.name));
    }
  }

  /** Whether a plain assignment anywhere in the story writes the global
   *  namespace of a namespace member's native (`math` of `math.abs`,
   *  `Story.assignsGlobally`). */
  protected namespaceAssigned(story: Story): boolean {
    const dot = this.name.indexOf(".");
    return dot > 0 && story.assignsGlobally(this.name.slice(0, dot));
  }

  // A call of a builtin the program engine dispatches: its arguments, then
  // `CallStd`, whose discard flag stands for the pop after a statement's
  // call. A `display` table that writes no newline sets the open flag. A
  // native function or operator is its arguments, padded with void or cut to
  // its arity as the runtime objects are, then `Native`; a namespace member
  // (`math.abs`) keeps them as the call passed them, under the call
  // arguments flag, since a script can replace its namespace with a table
  // whose member takes more (I-826). A call of a function
  // is its divert's code (`Divert.EmitCall`), then `Pop` where the value is
  // discarded. A read count or turns since is its target's symbol value, or
  // the variable that holds one, then `CountOf`.
  public override EmitExpression(emitter: ProgramEmitter): void {
    if (this._readsScriptValue) {
      emitter.recordResolution(this.resolutionKey!);
      for (const arg of this.args) {
        emitter.emitObject(arg);
      }
      this.emitScriptCall(emitter);
      return;
    }
    if (this.isTurnsSince || this.isReadCount) {
      if (this.countsAnyVisit && this.shouldPopReturnedValue) {
        return;
      }
      if (this.args.length !== 1) {
        emitter.unsupported(COUNT_WITHOUT_TARGET);
      }
      emitter.emitObject(this.args[0]!);
      this.emitCount(emitter);
      if (this.shouldPopReturnedValue) {
        emitter.emit(Op.Pop);
      }
      return;
    }
    if (this.isListBuiltin) {
      emitter.unsupported("list");
    }
    if (this.isStateAwareStdLib || NATIVE_FUNCTION_ARITIES.has(this.name)) {
      for (const arg of this.args) {
        emitter.emitObject(arg);
      }
      this.emitBuiltinCall(emitter);
      return;
    }
    this._proxyDivert.EmitCall(emitter);
    if (this.shouldPopReturnedValue) {
      emitter.emit(Op.Pop);
    }
  }

  private emitCount(emitter: ProgramEmitter): void {
    const flags =
      (this.isTurnsSince ? COUNT_TURNS : 0) |
      (this.countsAnyVisit ? COUNT_VISITED : 0);
    emitter.emit(Op.CountOf, 0, 0, flags);
    if (this.countsAnyVisit) {
      emitter.emit(Op.Int, 0);
      emitter.emit(Op.Native, emitter.string(">"), 2);
    }
  }

  private emitCountOfPassedArguments(emitter: ProgramEmitter): void {
    if (this.args.length !== 1) {
      for (let i = 0; i < this.args.length; i += 1) {
        emitter.emit(Op.Pop);
      }
      emitter.emit(Op.Const, 0, ConstValue.Nil);
    }
    this.emitCount(emitter);
    if (this.shouldPopReturnedValue) {
      emitter.emit(Op.Pop);
    }
  }

  private emitBuiltinCall(emitter: ProgramEmitter): void {
    if (this.isStateAwareStdLib) {
      let flags = this.shouldPopReturnedValue ? CALL_DISCARD : 0;
      if (this.name === "display" && displayLeavesLineOpen(this.args)) {
        flags |= CALL_OPEN;
      }
      emitter.emit(
        Op.CallStd,
        emitter.string(this.name),
        this.args.length,
        flags,
      );
      return;
    }
    const arity = NATIVE_FUNCTION_ARITIES.get(this.name)!;
    const callArgs = arity !== VARIADIC_ARITY && this.name.includes(".");
    if (arity !== VARIADIC_ARITY && !callArgs) {
      for (let i = this.args.length; i < arity; i += 1) {
        emitter.emit(Op.Const, 0, ConstValue.Void);
      }
      for (let i = arity; i < this.args.length; i += 1) {
        emitter.emit(Op.Pop);
      }
    }
    emitter.emit(
      Op.Native,
      emitter.string(this.name),
      this.args.length,
      callArgs ? NATIVE_CALL_ARGS : 0,
    );
    if (this.shouldPopReturnedValue) {
      emitter.emit(Op.Pop);
    }
  }

  private emitMethodCall(emitter: ProgramEmitter): void {
    const path = this.libraryPath!;
    const method = path.at(-1)!;
    const count = this.args.length + 1;
    const native = builtinMethodNative(method);
    if (native) {
      emitter.emit(Op.Native, emitter.string(native), count, NATIVE_RECEIVER_LAST);
    } else {
      emitMemberRead(emitter, path);
      emitter.emit(
        Op.CallValue,
        emitter.string(method),
        count,
        CALL_METHOD | CALL_RECEIVER_LAST,
      );
    }
    if (this.shouldPopReturnedValue) {
      emitter.emit(Op.Pop);
    }
  }

  private emitScriptCall(emitter: ProgramEmitter): void {
    const emitCall = () => {
      emitter.emit(Op.CallValue, 0, this.args.length);
      if (this.shouldPopReturnedValue) {
        emitter.emit(Op.Pop);
      }
    };
    const emitLibraryCall = () => {
      if (this.isTurnsSince || this.isReadCount) {
        this.emitCountOfPassedArguments(emitter);
      } else {
        emitter.emit(Op.GetVar, emitter.variable(this.name));
        emitCall();
      }
    };
    if (this.isColonCall) {
      emitLibraryMember(emitter, this.libraryPath!.slice(0, -1), emitLibraryCall, () =>
        this.emitMethodCall(emitter),
      );
    } else if (this.isTurnsSince || this.isReadCount) {
      emitLibraryMember(emitter, this.libraryPath!, emitLibraryCall, emitCall);
    } else if (this.libraryPath) {
      emitLibraryMember(emitter, this.libraryPath, () =>
        emitter.emit(Op.GetVar, emitter.variable(this.name)),
      );
      emitCall();
    } else {
      emitLibraryMember(emitter, [this.name], () => this.emitBuiltinCall(emitter), emitCall);
    }
  }

  private mayReadScriptValue(story: Story): boolean {
    if (this.mayReadLocal) {
      return true;
    }
    if (this.libraryPath) {
      return story.HidesLibrary(this.libraryPath[0]!);
    }
    return this.builtinPath !== null && story.MayAssignGlobally(this.name);
  }

  public override ResolveWith(context: Story): void {
    this._readsScriptValue = this.mayReadScriptValue(context);
    super.ResolveWith(context);

    // If we aren't using the proxy divert after all (e.g. if
    // it's a native function call), but we still have arguments,
    // we need to make sure they get resolved since the proxy divert
    // is no longer in the content array.
    if (!this.content.includes(this._proxyDivert) && this.args !== null) {
      for (const arg of this.args) {
        resolveChild(arg, context);
      }
    }

    // A native call, as preparation classified it.
    const arity = NATIVE_FUNCTION_ARITIES.get(this.name);
    if (
      !this.isTurnsSince &&
      !this.isReadCount &&
      !this.isListRange &&
      !this.isListRandom &&
      !this.isListBuiltin &&
      !this.isStateAwareStdLib &&
      !this._readsScriptValue &&
      arity !== undefined
    ) {
      this.CheckNativeArity(arity, context);
    }

    const countsSeveralTargets =
      this.name === "count.turns" && this.args.length > 1;
    if (
      (this.isTurnsSince || this.isReadCount || countsSeveralTargets) &&
      !this._readsScriptValue
    ) {
      this.CheckCountTarget();
    }
  }

  protected CheckCountTarget(): void {
    if (this._divertTargetToCount) {
      const divert = this._divertTargetToCount.divert;
      if (!divert.isGenerated) {
        throw new Error();
      }
      const attemptingTurnCountOfVariableTarget =
        divert.variableDivertName != null;

      if (attemptingTurnCountOfVariableTarget) {
        this.Error(
          `\`${divert.variableDivertName}\` is a variable, so remove the \`->\` before it: \`${this.authoredName}(${divert.variableDivertName})\`.`,
        );

        return;
      }

      // The program counts every counted symbol, so a found target needs
      // nothing more.
      if (divert.targetContent === null) {
        this.Error(
          `\`${this.authoredName}\` cannot find a scene, branch or label at \`${divert.target}\`.`,
        );
      }
    } else if (this._variableReferenceToCount) {
      if (!this._variableReferenceToCount.isReferencePrepared) {
        throw new Error();
      }

      if (this._variableReferenceToCount.resolvedAs === "count") {
        this.Error(
          `Should be \`${this.authoredName}(-> ${this._variableReferenceToCount.name})\`. Only a variable that holds a scene, branch or label is written without \`->\`.`,
        );
      }
    } else {
      this.Error(
        `\`${this.authoredName}\` takes the scene, branch or label to check, written with \`->\` before its name, as in \`${this.authoredName}(-> my_scene)\`.`,
      );
    }
  }

  public override readonly toString = (): string => {
    const strArgs = this.args.join(", ");
    return `${this.name}(${strArgs})`;
  };

  override OnResetRuntime(): void {
    this._divertTargetToCount = null;
    this._variableReferenceToCount = null;
  }
}
