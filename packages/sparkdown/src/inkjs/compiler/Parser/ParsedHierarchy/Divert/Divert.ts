import { DebugMetadata } from "../../../../../compiler/diagnostics/DebugMetadata";
import { report } from "../../../../../compiler/diagnostics/defineDiagnostics.ts";
import labelDiagnostics from "./labelArguments.diagnostics.ts";
import { detailOfReport } from "../../../../../compiler/diagnostics/wordedDiagnostics";
import { argumentCount, type Reported } from "../../../../../compiler/types/diagnosticTypes";
import type { DiagnosticDetail } from "../../../../../compiler/types/Error";
import { asOrNull } from "../../../../../compiler/types/TypeAssertion";
import { unresolvedVariable } from "../../../../../compiler/diagnostics/unresolvedNames";
import { isStdLibFunctionName } from "../../../../../program/stdlib/StdLibSignatures";
import { Argument } from "../Argument";
import { Expression } from "../Expression/Expression";
import { ObjectExpression } from "../Expression/ObjectExpression";
import { PartsExpression } from "../../../../../compiler/lower/display/partObjects";
import { ClosestFlowBase } from "../Flow/ClosestFlowBase";
import { FlowBase } from "../Flow/FlowBase";
import { FunctionCall } from "../FunctionCall";
import { Identifier } from "../Identifier";
import { currentResolutionEpoch } from "../CompileEpoch";
import { resolutionTap } from "../ResolutionTap";
import { ParsedObject } from "../Object";
import { Path } from "../Path";
import { Story } from "../Story";
import { ANY_GLOBAL } from "../Variable/StorePropertyAssignment";
import { GLOBALS_TABLE_NAME, VariableReference } from "../Variable/VariableReference";
import { DivertTarget } from "./DivertTarget";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import {
  CALL_TUNNEL,
  ConstValue,
  JUMP_ARGUMENTS,
  Op,
} from "../../../../../program/ProgramInstructions";
import {
  FACT_PARAMS,
  PARAM_REFERENCE,
  PARAM_VARARGS,
  UNDEFINED_FACT,
  parameterKinds,
} from "../../../../../program/ProgramFacts";
import {
  isLoopInternal,
  loopExitOf,
} from "../../../../../compiler/lower/memo/statementShape";
import {
  FLOW_CALL,
  flowCall,
  type FlowCallPlace,
  FUNCTION_DIVERT,
  functionDivert,
} from "../../../../../compiler/story/unsupportedConstructMessage";

const isShownInLine = (call: ParsedObject): boolean => {
  for (let at = call.parent; at; at = at.parent) {
    if (at instanceof FunctionCall) {
      return at.name === "display";
    }
    if (
      !(at instanceof PartsExpression) &&
      !(at instanceof ObjectExpression) &&
      !(at instanceof Divert)
    ) {
      return false;
    }
  }
  return false;
};

export class Divert extends ParsedObject {
  public readonly args: Expression[] = [];

  public readonly pathIdentifiers: Identifier[] | null = null;
  public readonly target: Path | null = null;

  // Cross-node cache of the resolved target PARSED node, epoch-guarded: a
  // reused (not regenerated) divert would otherwise keep pointing at a STALE
  // node when its target flow was rebuilt or deleted — validating arity
  // against the old signature and skipping "target not found". A stale epoch
  // reads as `null`, which makes `ResolveTargetContent`'s short-circuit
  // re-resolve once per compile. Within one compile the behavior is
  // unchanged (preparation and resolve share the epoch).
  private _targetContent: ParsedObject | null = null;
  private _targetContentEpoch: number = -1;
  // Epoch of the last `variableDivertName` assignment (variable targets and
  // the unresolved-call promotion below). A reused divert keeps it across
  // compiles, so a stale variable-divert must be cleared and re-derived —
  // otherwise `-> foo` promoted while `foo` was missing would never resolve
  // back to the knot once `foo` exists again.
  private _variableDivertEpoch: number = -1;
  get targetContent(): ParsedObject | null {
    return this._targetContentEpoch === currentResolutionEpoch()
      ? this._targetContent
      : null;
  }
  set targetContent(value: ParsedObject | null) {
    this._targetContent = value;
    this._targetContentEpoch = value === null ? -1 : currentResolutionEpoch();
  }
  /** The target the divert holds, whatever epoch resolved it: the program
   *  path's resolver moves a target it kept from an earlier compile onto the
   *  object that stands for it now (`ProgramResolver.retarget`), so that the
   *  earlier compile's objects are not kept through it (#656). */
  get heldTargetContent(): ParsedObject | null {
    return this._targetContent;
  }

  // What the divert's preparation (`Prepare`) leaves on the divert itself
  // (#705): that it ran, the variable a divert to a variable's value names,
  // and whether the divert calls an external function.
  protected _generated = false;
  private _variableDivertName: string | null = null;
  private _isExternal = false;

  /** The variable whose value the divert goes to, when its target is one. */
  get variableDivertName(): string | null {
    return this._variableDivertName;
  }

  /** Whether the divert was prepared since its last `ResetRuntime`. */
  get isGenerated(): boolean {
    return this._generated;
  }

  /** Whether the divert calls a function the host binds (`external`). */
  get isExternal(): boolean {
    return this._isExternal;
  }

  get variableDivertPlace(): string {
    return this.pathIdentifiers?.[0]?.place ?? "";
  }

  get placedVariableDivertName(): string {
    return `${this._variableDivertName ?? ""}${this.variableDivertPlace}`;
  }

  protected setVariableDivertName(name: string | null): void {
    this._variableDivertName = name;
  }

  /** What preparation sets afresh. */
  protected beginGeneration(): void {
    this._generated = true;
    this._variableDivertName = null;
    this._isExternal = false;
  }

  public isFunctionCall: boolean = false;
  // The call's argument list has a syntax error, reported where it was
  // read, so its arguments are not the call's to check (I-1428).
  public argumentsMalformed: boolean = false;
  public isEmpty: boolean = false;
  public isTunnel: boolean = false;
  public isThread: boolean = false;
  public writtenAt: DebugMetadata | null = null;
  public checksCallee: boolean = false;

  get isEnd(): boolean {
    return Boolean(this.target && this.target.dotSeparatedComponents === "END");
  }

  get isDone(): boolean {
    return Boolean(
      this.target && this.target.dotSeparatedComponents === "DONE",
    );
  }

  constructor(
    pathIdentifiers?: Identifier[] | null | undefined,
    args?: Expression[],
  ) {
    super();

    if (pathIdentifiers) {
      this.pathIdentifiers = pathIdentifiers;
      const target = new Path(pathIdentifiers);
      this.target = target;
    }

    if (args) {
      this.args = args;
      this.AddContent(args);
    }
  }

  override get typeName(): string {
    return "Divert";
  }

  // The two built-in targets are instructions of their own, as they are
  // control commands of the runtime tree. A `break` or `continue`, which the
  // lowering writes as a divert to a label of its loop, leaves the blocks up
  // to the loop's body, or jumps within the chunk when the loop's body is the
  // chunk's own code (`emitLoopExit`). Any other divert is a jump to its target's symbol, or
  // to the symbol value a variable holds (`JumpSym`, `JumpVar`); a tunnel
  // calls its target (`Call`, `CallVar` with the tunnel flag); and a thread
  // forks around its jump, the original resuming after it when the fork
  // ends (docs/engine/binary-program.md, section 3).
  public override EmitProgram(emitter: ProgramEmitter): void {
    const exit = loopExitOf.get(this);
    if (this.isEnd) {
      emitter.emit(Op.End);
      return;
    }
    if (this.isDone) {
      emitter.emit(Op.Done);
      return;
    }
    if (exit) {
      emitter.emitLoopExit(this, exit);
      return;
    }
    if (this._isExternal) {
      emitter.unsupported("external");
    }
    const passes = this.EmitArguments(emitter);
    const thread = this.isThread ? emitter.jump(Op.Thread) : null;
    this.EmitJump(
      emitter,
      this.isTunnel ? CALL_TUNNEL : -1,
      passes ? JUMP_ARGUMENTS : 0,
    );
    if (thread) {
      emitter.bind(thread);
    }
  }

  public EmitArguments(emitter: ProgramEmitter): boolean {
    if (this.args.length === 0) {
      return false;
    }
    let kinds: string[] = [];
    if (this._variableDivertName == null) {
      const symbol = emitter.targetSymbol(
        this.targetContent,
        this.writtenTargetName,
      );
      const params = emitter.fact(symbol, FACT_PARAMS);
      kinds = params === "" || params === UNDEFINED_FACT ? [] : params.split(",");
    }
    const variadic = kinds[kinds.length - 1] === PARAM_VARARGS;
    const regular = variadic ? kinds.length - 1 : kinds.length;
    this.EmitPassedArguments(emitter, kinds);
    for (let p = this.args.length; p < regular; p += 1) {
      emitter.emit(Op.Const, 0, ConstValue.Nil);
    }
    if (variadic) {
      emitter.emit(Op.Pack, Math.max(0, this.args.length - regular));
    }
    return true;
  }

  /** Each argument as the parameter it lands in takes it (`kinds`, the
   *  target's `FACT_PARAMS`): a pointer at the variable for a by-reference
   *  one, and its value otherwise, as a call and a divert that passes
   *  arguments both push them. */
  protected EmitPassedArguments(
    emitter: ProgramEmitter,
    kinds: readonly string[],
  ): void {
    this.args.forEach((arg, i) => {
      if (kinds[i] === PARAM_REFERENCE) {
        const name = asOrNull(arg, VariableReference)?.placedName;
        if (name == null) {
          emitter.unsupported("a by-reference argument that is no variable");
        }
        emitter.emit(Op.VarPtr, emitter.variable(name));
      } else {
        emitter.emitObject(arg);
      }
    });
  }

  /** The jump of a divert to its target, or with `tunnelFlags` set, the call
   *  of its target as a tunnel, with `JUMP_ARGUMENTS` among `argFlags` when
   *  the divert pushed arguments for it. The chunk records the jump's
   *  resolution (`programJumpKey`), and refers to the target's symbol by no
   *  fact about it: a jump's code is the same whatever the program defines
   *  the symbol as, or whether it defines it at all, so the chunk is kept
   *  while the target disappears and comes back (section 2, A symbol that
   *  disappears). The arguments a divert passes read the target's
   *  parameters (`EmitArguments`). */
  public EmitJump(emitter: ProgramEmitter, tunnelFlags = -1, argFlags = 0): void {
    const key = this.programJumpKey;
    if (key !== null) {
      emitter.recordResolution(key);
    }
    const variable = this._variableDivertName;
    if (variable != null) {
      if (tunnelFlags >= 0) {
        emitter.emit(Op.CallVar, emitter.string(this.placedVariableDivertName), 0, tunnelFlags);
      } else {
        emitter.emit(Op.JumpVar, emitter.string(this.placedVariableDivertName));
      }
      return;
    }
    const target = this.targetContent;
    if (target instanceof FlowBase && target.isFunction) {
      emitter.unsupported(FUNCTION_DIVERT);
    }
    const symbol = emitter.targetSymbol(target, this.writtenTargetName);
    emitter.referenceTarget(symbol);
    if (tunnelFlags >= 0) {
      emitter.emit(Op.Call, symbol, 0, tunnelFlags | argFlags);
    } else {
      emitter.emit(Op.JumpSym, symbol, 0, argFlags);
    }
  }

  /** The target as the divert writes it, dots joining its parts. */
  get writtenTargetName(): string {
    return this.target?.dotSeparatedComponents ?? "";
  }

  /** How the divert's target resolved, as the chunk of its statement records
   *  it: the symbol its jump names, which is the qualified name of the
   *  target it found or, for a target it found none of, the name as written,
   *  or the variable whose value it jumps to; for a divert that passes
   *  arguments to a flow it found, with the kind of each of the flow's
   *  parameters. A divert the program does not
   *  emit as a jump has none: a call, `done`, `fin`, a loop's own diverts,
   *  and a function held as a value, whose symbol the chunk records apart. */
  get programJumpKey(): string | null {
    if (
      this.isFunctionCall ||
      this.isEnd ||
      this.isDone ||
      loopExitOf.has(this) ||
      isLoopInternal(this)
    ) {
      return null;
    }
    const variable = this._variableDivertName;
    if (variable != null) {
      return `jump:${this.placedVariableDivertName}:variable`;
    }
    const target = this.targetContent;
    if (target instanceof FlowBase && target.isFunction) {
      return null;
    }
    const jump = `jump:${target?.programSymbolName ?? this.writtenTargetName}`;
    // A divert that passes arguments pushes them as its target's parameters
    // take them (`EmitArguments`), as a call's resolution names its
    // callee's (`callResolutionKey`).
    return this.args.length > 0 && target instanceof FlowBase
      ? `${jump}:${parameterKinds(target.args)}`
      : jump;
  }

  /** A function call's code: its arguments, then the call. A function the
   *  compile found is called by its symbol (`Call`), with a pointer for each
   *  argument it takes by reference.
   *  A name that is no function the compile found is read as a variable
   *  before the arguments, and `CallVar` calls what it held. Both carry the
   *  number of arguments written, and the call arranges those arguments for
   *  the function it enters: its parameters, the surplus dropped and the
   *  missing nil, or for a variadic function its fixed parameters with the
   *  rest packed into the one value its `...` binds. */
  public EmitCall(emitter: ProgramEmitter): void {
    const target = this.targetContent;
    const variable = this._variableDivertName;
    if (this._isExternal) {
      emitter.unsupported("external");
    }
    emitter.recordResolution(this.callResolutionKey);
    if (variable != null) {
      const name = emitter.string(this.placedVariableDivertName);
      emitter.emit(Op.GetVar, name);
      for (const arg of this.args) {
        emitter.emitObject(arg);
      }
      emitter.emit(Op.CallVar, name, this.args.length);
      return;
    }
    const flow = asOrNull(target, FlowBase);
    if (!flow || !flow.isFunction) {
      emitter.unsupported(FLOW_CALL);
    }
    // How each argument is passed is what the symbol table says of the
    // callee's parameters, read through the emitter, which records the read
    // in the chunk's reference table: a change to the parameter list emits
    // this chunk again (docs/engine/binary-program.md, section 1, Identity).
    const symbol = emitter.functionSymbol(flow);
    emitter.reference(symbol);
    const params = emitter.fact(symbol, FACT_PARAMS);
    this.EmitPassedArguments(emitter, params === "" ? [] : params.split(","));
    emitter.emit(Op.Call, symbol, this.args.length);
  }

  /** How a function call's target resolved, as the chunk of its statement
   *  records it: a variable read when the call runs, or a function and the
   *  kind of each of its parameters (the call passes a by-reference one a
   *  pointer at its argument). */
  get callResolutionKey(): string {
    const name = this.target?.dotSeparatedComponents ?? "";
    const variable = this._variableDivertName;
    if (variable != null) {
      return `call:${this.placedVariableDivertName}:variable`;
    }
    const flow = asOrNull(this.targetContent, FlowBase);
    if (!flow) {
      return `call:${name}:none`;
    }
    const params = (flow.args ?? [])
      .map((p) => (p.isByReference ? "ref" : p.isVararg ? "..." : "value"))
      .join(",");
    return `call:${name}:${flow.isFunction ? "function" : "flow"}:${params}`;
  }

  /** The early resolution of the target, the checks of the arguments
   *  against the target's parameters, and the arguments prepared, stopping
   *  at the first by-reference argument it refuses. */
  protected override Prepare(): boolean {
    if (this.isEnd || this.isDone) {
      return true;
    }
    this.beginGeneration();
    this.ResolveTargetContent();
    // A function call's arguments are checked against the function it calls
    // as its references resolve, once the story's assignments say whether it
    // calls the function or a global that rebinds it.
    if (!this.isFunctionCall) {
      this.CheckArgumentValidity();
    }
    let targetArguments: Argument[] | null = null;
    if (this.targetContent) {
      targetArguments = (this.targetContent as FlowBase).args;
    }
    const targetIsVariadic =
      !!targetArguments &&
      targetArguments.length > 0 &&
      !!targetArguments[targetArguments.length - 1]!.isVararg;
    const packsArguments = targetIsVariadic && !this.isFunctionCall;
    const requiresArgCodeGen =
      (this.args !== null && this.args.length > 0) || packsArguments;
    if (!requiresArgCodeGen) {
      return true;
    }
    for (let ii = 0; ii < this.args.length; ++ii) {
      const argToPass: Expression = this.args[ii]!;
      let argExpected: Argument | null = null;
      if (targetArguments && ii < targetArguments.length) {
        argExpected = targetArguments[ii]!;
      }
      if (argExpected && argExpected.isByReference) {
        if (!this.CheckByReferenceArgument(argToPass, argExpected)) {
          break;
        }
      } else {
        argToPass.PrepareIntoContainer();
      }
    }
    return true;
  }

  /** The checks preparation makes of an argument passed to a by-reference
   *  parameter: it names a variable, and not a flow whose
   *  read count it would pass. The first that fails is reported and the
   *  result is null, which stops the arguments; otherwise the result is the
   *  variable's reference. */
  protected CheckByReferenceArgument(
    argToPass: Expression,
    argExpected: Argument,
  ): VariableReference | null {
    const varRef = asOrNull(argToPass, VariableReference);
    if (!varRef) {
      this.Error(
        `Expected variable name to pass by reference to 'ref ${argExpected.identifier}' but saw ${argToPass}`,
      );
      return null;
    }
    // Check that we're not attempting to pass a read count by reference
    const targetPath = new Path(varRef.pathIdentifiers);
    const targetForCount: ParsedObject | null =
      targetPath.ResolveFromContext(this);
    if (targetForCount) {
      this.Error(
        `can't pass a read count by reference. \`${
          targetPath.dotSeparatedComponents
        }\` is a scene, branch or label, but \`${
          this.target!.dotSeparatedComponents
        }\` requires the name of a variable to be passed.`,
      );
      return null;
    }
    return varRef;
  }

  // When the divert is to a target that's actually a variable name
  // rather than an explicit knot/stitch name, try interpretting it
  // as such by getting the variable name.
  public readonly PathAsVariableName = () =>
    this.target ? this.target.firstComponent : null;

  // Whether the author binds `name` somewhere the divert can read it: an
  // assignment to the global anywhere in the story (`& game = -> there`,
  // whichever flow or callable holds it, since a global write is visible
  // everywhere; `Story.globalAssignmentNames` leaves out a write to a
  // parameter or local of that name), a parameter or local
  // (`variableDeclarations`) of the flow this divert belongs to, or, in a
  // branch, a parameter of its scene, which a scene that has no lines of its
  // own falls through into its first branch with. A scene's or a branch's
  // locals are that flow's (`flowScopesOf`): a divert into a branch opens
  // the scene's scope fresh, so neither the scene's locals nor a sibling
  // branch's are ever in scope there. A story-level divert has no such flow
  // and only the global assignments apply to it.
  //
  // This decides only the severity of the report, never its absence. Whether
  // such a binding holds a divert target when the divert runs depends on the
  // path taken: a parameter is bound at the flow's head and not when the
  // flow is entered at a label, a local is set only if its statement ran and
  // in the call-stack element it ran in, a tunnel pushes a fresh element,
  // and a global assignment binds only once it has run. None of that is
  // modelled, and the assigned value is not inspected; a binding makes the
  // report a warning that names the condition, and none makes it an error.
  // Callables are a boundary for locals in both directions: a callable
  // written in a scene is hoisted to the top level, so its body is never
  // inside the scene's flow, and a callable's divert-target literals are not
  // captured as upvalues, so the same holds for one nested in another
  // callable. Neither this walk nor the index treats a loop body specially;
  // they see whatever statements the flow holds. A `while` or `for` body
  // written in a scene currently contributes none (#470), so nothing
  // declared or assigned there is seen and the report stays an error.
  private hasAuthoredBinding(name: string, story: Story): boolean {
    if (story.globalAssignmentNames().has(name)) {
      return true;
    }
    const own = asOrNull(ClosestFlowBase(this), FlowBase);
    if (!own || own === own.story) {
      return false;
    }
    const takes = (candidate: FlowBase): boolean =>
      candidate.args?.some((arg) => arg.identifier?.name === name) ?? false;
    if (takes(own) || own.variableDeclarations.has(name)) {
      return true;
    }
    if (own.isFunction) {
      return false;
    }
    const scene = asOrNull(ClosestFlowBase(own), FlowBase);
    return !!scene && scene !== scene.story && !scene.isFunction && takes(scene);
  }

  // A bare `name = …` makes `name` a global only as its assignment resolves
  // (`VariableAssignment.ResolveWith`), after every divert prepared in the
  // compile has found its target. A divert a reused flow carries finds its
  // target again after that, and gives way to a flow of the name as a divert
  // prepared in the compile does: a function of the name is called rather
  // than the global.
  private autoGlobalGivesWay(name: string, isGlobal: boolean): boolean {
    if (!isGlobal) {
      return false;
    }
    const declaration = this.story.variableDeclarations.get(name);
    return (
      declaration !== undefined &&
      !declaration.isDeclaration &&
      this.target?.ResolveFromContext(this) != null
    );
  }

  // `ResolveVariableWithName` finds a `local` anywhere in the divert's flow,
  // whatever block declared it. One whose block has closed before the
  // divert, or that is declared after it, does not bind the name there, as
  // Luau scopes a local (`IsLocalInScope`), and gives way to a flow of the
  // name: a function declared with `...` in the enclosing function, called
  // after a block that declared a local of its name, is called.
  private endedLocalGivesWay(
    name: string,
    scope: FlowBase,
    isTemporary: boolean,
  ): boolean {
    return (
      isTemporary &&
      !scope.IsLocalInScope(name, this) &&
      this.target?.ResolveFromContext(this) != null
    );
  }

  // Whether this is a call of a function written at the top level whose name
  // a plain assignment or a store through the globals table anywhere in the
  // story writes to the global scope (`Story.assignsGlobally`, which reads
  // only the name): `"name"`; or, failing that, which a store through the
  // globals table whose key the compiler cannot name may write
  // (`ANY_GLOBAL`, I-1394): `"any"`; null for neither. A function nested in
  // another is a value of that function's scope, which its lowering rebinds
  // itself.
  private callsReboundFunction(story: Story): "name" | "any" | null {
    const name = this.target?.firstComponent;
    if (
      !this.isFunctionCall ||
      this.variableDivertName != null ||
      this.target?.numberOfComponents !== 1 ||
      !name
    ) {
      return null;
    }
    const flow = asOrNull(this.targetContent, FlowBase);
    if (!flow || !flow.isFunction || ClosestFlowBase(flow) !== story) {
      return null;
    }
    if (story.assignsGlobally(name)) {
      return "name";
    }
    return story.assignsGlobally(ANY_GLOBAL) ? "any" : null;
  }

  public readonly ResolveTargetContent = (): void => {
    if (this.isEmpty || this.isEnd) {
      return;
    }

    if (this.targetContent === null) {
      // Is target of this divert a variable name that will be de-referenced
      // at runtime? If so, there won't be any further reference resolution
      // we can do at this point.
      let variableTargetName = this.PathAsVariableName();
      if (variableTargetName !== null) {
        const flowBaseScope = asOrNull(ClosestFlowBase(this), FlowBase);
        if (flowBaseScope) {
          const resolveResult = flowBaseScope.ResolveVariableWithName(
            variableTargetName,
            this,
            this.variableDivertPlace,
          );

          if (
            resolveResult.found &&
            !this.autoGlobalGivesWay(variableTargetName, resolveResult.isGlobal) &&
            !this.endedLocalGivesWay(
              variableTargetName,
              flowBaseScope,
              resolveResult.isTemporary,
            )
          ) {
            // A parameter needs no divert-target marking to be diverted to:
            // parameters are untyped, and `name: ->` is only an annotation.
            this.setVariableDivertName(variableTargetName);
            this._variableDivertEpoch = currentResolutionEpoch();
            return;
          }
        }
      }

      if (!this.target) {
        throw new Error();
      }

      this.targetContent = this.target.ResolveFromContext(this);
    }
  };

  public override ResolveWith(context: Story): void {
    if (this.isEmpty || this.isEnd || this.isDone) {
      return;
    } else if (!this._generated) {
      // A divert whose preparation never ran has nothing to resolve: the
      // proxy divert of a builtin call that reported its arguments, as
      // `READ_COUNT(-> a > b)` does, stays among the call's content
      // unprepared. Throwing here would end the resolution at this object,
      // leaving every name after it unresolved in a cold compile while an
      // incremental compile keeps the resolutions of the statements it
      // carried.
      return;
    }

    // A variable-divert derived in a PREVIOUS compile (reused divert)
    // must be re-derived against the current tree — see
    // `_variableDivertEpoch`. Clearing it re-opens both retry paths below.
    if (
      this.variableDivertName != null &&
      this._variableDivertEpoch !== currentResolutionEpoch()
    ) {
      this.setVariableDivertName(null);
    }

    // Retry variable-target resolution. `ResolveTargetContent` ran
    // early during `Prepare`; at that point Luau auto-globals
    // (`Y = function...`) hadn't yet been registered in
    // `story.variableDeclarations` (registration happens during
    // `VariableAssignment.ResolveWith`, a later phase). Re-running here
    // lets the divert pick up auto-globals registered between the two
    // phases. Cheap idempotent re-run — already-resolved targets short-circuit inside
    // `ResolveTargetContent`.
    if (
      this.targetContent === null &&
      this.variableDivertName == null
    ) {
      this.ResolveTargetContent();
    }

    // A call of a top-level function whose name the story also assigns as a
    // global calls what the global holds when the call runs: Luau's
    // `function f` is `f = function`, so `f = g` anywhere rebinds `f`. Until
    // an assignment runs the global is unset, and a call through it reaches
    // the function of its name (`callVariableTarget`). A story that never
    // assigns the name keeps the direct call. A store through the globals
    // table whose key the compiler cannot name (`_G[k] = g`) may write any
    // global, so with one in the story every such call goes through its
    // global (I-1394).
    const rebound = this.callsReboundFunction(context);
    if (rebound) {
      this.setVariableDivertName(this.target!.firstComponent);
      this._variableDivertEpoch = currentResolutionEpoch();
    }

    // The program jumps to its target's symbol (`EmitJump`).

    // A call through a variable passes whatever function the variable holds
    // when it runs the arguments that function takes, so only a direct call
    // is held to its function's parameters; and a call that goes through its
    // global only because a store whose key the compiler cannot name might
    // write it, which is still held to the function the story names.
    if (
      this.isFunctionCall &&
      (this.variableDivertName == null || rebound === "any")
    ) {
      this.CheckArgumentValidity();
    }

    const capturedBy = this.variableDivertName;
    if (
      capturedBy != null &&
      !this.isFunctionCall &&
      !this.isReportedByHolder &&
      (!(this.parent instanceof DivertTarget) ||
        this.missesFlowForBuiltin(context)) &&
      context.builtinGlobalNames.has(capturedBy)
    ) {
      const entry = {
        name: capturedBy,
        divert: this,
        warning: this.hasAuthoredBinding(capturedBy, context),
      };
      const note = () => context.builtinGlobalDiverts.push(entry);
      const tap = resolutionTap();
      if (tap) {
        tap.builtinDivert(entry, note);
      } else {
        note();
      }
    }

    // Resolve children (the arguments)
    super.ResolveWith(context);

    // May be null if it's a built in function (e.g. TURNS_SINCE)
    // or if it's a variable target.
    const targetFlow = asOrNull(this.targetContent, FlowBase);
    if (this.callsNoFunction) {
      this.ReportFlowCall(this.targetContent!);
    } else if (
      targetFlow?.isFunction &&
      !this.isFunctionCall &&
      !(this.parent instanceof DivertTarget)
    ) {
      this.Report(
        functionDivert(targetFlow.identifier?.name ?? ""),
        this.pathIdentifiers ? new Identifier(...this.pathIdentifiers) : this,
      );
    }

    // Check validity of target content
    const targetWasFound = this.targetContent !== null;
    let isBuiltIn: boolean = false;
    let isExternal: boolean = false;

    // NOTE for incremental reuse: the external branch below sets
    // `isExternal`, which preparation resets. Adding, removing, renaming, or
    // re-arity-ing an `EXTERNAL` is a structural change that disables flow
    // reuse for that compile (see the root-region descriptor in
    // `SparkdownCompiler.parseIncrementally`), so a reused divert can never
    // outlive its external declaration.

    if (!this.target) {
      throw new Error();
    } else if (this.target.numberOfComponents === 1) {
      if (!this.target.firstComponent) {
        throw new Error();
      }

      isBuiltIn =
        FunctionCall.IsBuiltIn(this.target.firstComponent) &&
        (this.isFunctionCall ||
          isStdLibFunctionName(this.target.firstComponent));

      // Client-bound function?
      isExternal = context.IsExternal(this.target.firstComponent);

      if (isBuiltIn || isExternal) {
        // A scene or branch may share a builtin's name (`scene next`), and a
        // divert that found it goes there.
        if (!this.isFunctionCall && !targetWasFound && !this.isReportedByHolder) {
          // Placed on the target's name, like `target not found` below: the
          // divert itself may have no position but its scene's.
          this.Report(
            functionDivert(this.target.firstComponent),
            this.pathIdentifiers?.[0] ?? this,
          );
        }

        if (isExternal) {
          this._isExternal = true;

          this.CheckExternalArgumentValidity(context);
        }

        return;
      }
    }

    // Variable target?
    if (this.variableDivertName != null) {
      return;
    }

    if (!targetWasFound && !isBuiltIn && !isExternal) {
      // Luau-superset semantics: a bare `NAME(args)` call lowers to a
      // Divert(-> NAME) with `isFunctionCall = true`. If NAME doesn't
      // resolve to a knot at compile time, Luau allows the call to
      // proceed — the runtime resolves the global, and a missing one
      // fails at call time rather than compile time. Promote
      // single-component unresolved CALL targets to variable-target
      // diverts so the runtime variable-divert path takes over (it
      // handles closures, `__stdlib_fn` markers, `__call` metatables,
      // etc.).
      //
      // Ink-style standalone diverts (`-> nowhere`) keep the compile-
      // time error — those are explicit divert-to-knot syntax with no
      // Luau equivalent, and silently routing them to the runtime
      // would hide genuine typos in ink stories. The `isFunctionCall`
      // flag distinguishes the two: it's set when the call site was
      // `foo()` (or `func foo()` etc.), false when it was `-> foo`.
      // Multi-component paths also stay as errors — they look like
      // knot navigation that genuinely failed (`-> a.b.c`).
      if (
        this.isFunctionCall &&
        this.target.numberOfComponents === 1 &&
        this.target.firstComponent
      ) {
        this.setVariableDivertName(this.target.firstComponent);
        this._variableDivertEpoch = currentResolutionEpoch();
        this.ReportUnknownCallee(this.target.firstComponent, context);
        return;
      }
      if (this.isReportedByHolder) {
        return;
      }
      this.Error(
        `target not found: \`${this.target}\``,
        this.pathIdentifiers ? new Identifier(...this.pathIdentifiers) : this,
      );
    }
  }

  public missesFlowForBuiltin(story: Story): boolean {
    const name = this.variableDivertName;
    if (
      name == null ||
      !story.builtinGlobalNames.has(name) ||
      this.hasAuthoredBinding(name, story)
    ) {
      return false;
    }
    const meant = this.target?.ResolveBaseTarget(this) ?? null;
    return meant !== null && !asOrNull(meant, FlowBase)?.isFunction;
  }

  private get isReportedByHolder(): boolean {
    return this.parent instanceof DivertTarget && this.parent.isReportedByHolder;
  }

  private get callsNoFunction(): boolean {
    return (
      this.isFunctionCall &&
      this.targetContent !== null &&
      !asOrNull(this.targetContent, FlowBase)?.isFunction
    );
  }

  private ReportFlowCall(called: ParsedObject): void {
    const flow = asOrNull(called, FlowBase);
    this.Report(
      flowCall({
        name: this.writtenTargetName,
        kind: flow?.authoredKind ?? "label",
        place: this.callPlace(),
        takesArguments: !!flow?.hasParameters,
      }),
      this.calledName,
    );
  }

  get calledName(): ParsedObject | Identifier {
    const name = this.pathIdentifiers?.[0];
    return name?.debugMetadata ? name : this;
  }

  private callPlace(): FlowCallPlace {
    const caller = asOrNull(ClosestFlowBase(this), FlowBase);
    const call = asOrNull(this.parent, FunctionCall);
    if (caller?.isHandler) return "handler";
    if (caller?.isFunction || !call) return "value";
    if (call.shouldPopReturnedValue) return "statement";
    return isShownInLine(call) ? "line" : "value";
  }

  private ReportUnknownCallee(name: string, story: Story): void {
    if (
      !this.checksCallee ||
      name === GLOBALS_TABLE_NAME ||
      isStdLibFunctionName(name) ||
      story.MayAssignGlobally(name)
    ) {
      return;
    }
    const { message, isWarning, detail } = unresolvedVariable(name);
    this.Error(message, this.pathIdentifiers?.[0], isWarning, this, detail);
  }

  // Returns false if there's an error
  public readonly CheckArgumentValidity = (): void => {
    if (this.isEmpty || this.argumentsMalformed) {
      return;
    }

    // Argument passing: Check for errors in number of arguments
    let numArgs = 0;
    if (this.args !== null && this.args.length > 0) {
      numArgs = this.args.length;
    }

    // Missing content?
    // Can't check arguments properly. It'll be due to some
    // other error though, so although there's a problem and
    // we report false, we don't need to report a specific error.
    // It may also be because it's a valid call to an external
    // function, that we check at the resolve stage.
    if (this.targetContent === null || this.callsNoFunction) {
      return;
    }

    const targetFlow = asOrNull(this.targetContent, FlowBase);

    // A divert to a function is reported once, on its target, by
    // `ResolveWith` (#1708); its arguments are not checked on top of that.
    if (
      targetFlow?.isFunction &&
      !this.isFunctionCall &&
      !(this.parent instanceof DivertTarget)
    ) {
      return;
    }

    // No error, crikey!
    if (numArgs === 0 && (targetFlow === null || !targetFlow.hasParameters)) {
      return;
    } else if (targetFlow === null && numArgs > 0) {
      this.Report(report(labelDiagnostics["label-with-arguments"], { label: this.writtenTargetName }), this.writtenAt);
      return;
    } else if (
      targetFlow !== null &&
      (targetFlow.args === null || (!targetFlow.args && numArgs > 0))
    ) {
      this.Error(`target (${targetFlow.name}) doesn't take parameters`, null, false, this, argumentCount(String(targetFlow.name)));
      return;
    } else if (this.parent instanceof DivertTarget) {
      if (numArgs > 0) {
        this.Error(`can't store arguments in a divert target variable`);
      }

      return;
    }

    const paramCount = targetFlow!.args!.length;
    // Variadic target: `function f(a, b, ...)` — the trailing
    // `...` consumes any surplus positional args (zero or more).
    // Lua semantics: under-supplied args become nil, so even
    // regular params on a variadic function are effectively
    // optional (`function f(a, ...) ... end; f()` is valid;
    // `a` binds to nil). Non-variadic targets keep the strict
    // exact-arity check sparkdown has had since legacy ink.
    const targetIsVariadicTarget =
      paramCount > 0 && !!targetFlow!.args![paramCount - 1]!.isVararg;
    const minRequired = targetIsVariadicTarget
      ? 0
      : targetFlow!.args!.findLastIndex((arg) => !arg.admitsNil) + 1;
    const fillsRemaining =
      this.isFunctionCall && !!this.args.at(-1)?.fillsRemainingPlaces;
    const missesRequired = numArgs < minRequired && !fillsRemaining;
    const exceedsMax = !targetIsVariadicTarget && numArgs > paramCount;
    if (missesRequired || exceedsMax) {
      let butClause: string;
      if (numArgs === 0) {
        butClause = "but there weren't any passed to it";
      } else if (missesRequired) {
        butClause = `but only got ${numArgs}`;
      } else {
        butClause = `but got ${numArgs}`;
      }

      const requiresClause = targetIsVariadicTarget
        ? `at least ${minRequired} argument${minRequired === 1 ? "" : "s"}`
        : `${paramCount} argument${paramCount === 1 ? "" : "s"}`;

      this.Error(
        `to \`${
          targetFlow!.identifier
        }\` requires ${requiresClause}, ${butClause}`,
        null,
        false,
        this,
        argumentCount(String(targetFlow!.identifier)),
      );

      return;
    }

    // Light type-checking for divert target arguments. Iterate only
    // up to `numArgs` so a variadic target with fewer-than-formal
    // call-site args doesn't crash on `this.args[ii]` being undefined.
    const checkCount = Math.min(paramCount, numArgs);
    for (let ii = 0; ii < checkCount; ++ii) {
      const flowArg: Argument = targetFlow!.args![ii]!;
      const divArgExpr: Expression = this.args[ii]!;

      // Expecting a divert target as an argument, let's do some basic type checking
      if (flowArg.isDivertTarget) {
        // Not passing a divert target or any kind of variable reference?
        let varRef = asOrNull(divArgExpr, VariableReference);
        if (!(divArgExpr instanceof DivertTarget) && varRef === null) {
          this.Error(
            `Target \`${
              targetFlow!.identifier
            }\` expects a divert target for the parameter named -> ${
              flowArg.identifier
            } but saw \`${divArgExpr}\``,
            divArgExpr,
          );
        } else if (varRef) {
          // Passing 'a' instead of '-> a'?
          // i.e. read count instead of divert target
          // Unfortunately have to manually resolve here since we're still in code gen
          const knotCountPath = new Path(varRef.pathIdentifiers);
          const targetForCount: ParsedObject | null =
            knotCountPath.ResolveFromContext(varRef);
          if (targetForCount) {
            this.Error(
              `Passing read count of \`${knotCountPath.dotSeparatedComponents}\` instead of a divert target. You probably meant \`${knotCountPath}\``,
            );
          }
        }
      }
    }

  };

  public readonly CheckExternalArgumentValidity = (context: Story): void => {
    const externalName: string | null = this.target
      ? this.target.firstComponent
      : null;
    const external = context.externals.get(externalName as string);
    if (!external) {
      throw new Error("external not found");
    }

    const externalArgCount: number = external.argumentNames.length;
    let ownArgCount = 0;
    if (this.args) {
      ownArgCount = this.args.length;
    }

    if (ownArgCount !== externalArgCount) {
      this.Error(
        `incorrect number of arguments sent to external function \`${externalName}\`. Expected ${externalArgCount} but got ${ownArgCount}`,
      );
    }
  };

  public override Report(reported: Reported, source: ParsedObject | Identifier | DebugMetadata | null = null): void {
    super.Error(reported.message.value, source, reported.severity !== "error", this, detailOfReport(reported));
  }

  public override Error(
    message: string,
    source:
      | ParsedObject
      | Identifier
      | ParsedObject
      | DebugMetadata
      | null = null,
    isWarning: boolean = false,
    _raiser?: ParsedObject,
    detail?: DiagnosticDetail,
  ): void {
    // Could be getting an error from a nested Divert
    if (source !== this && source) {
      // Forward the warning flag — without it, a warning emitted on
      // a child object (e.g. a DivertTarget's "Can't use a divert
      // target like that" Luau-superset hint) gets re-routed as a
      // severity-1 error when the propagation path crosses a Divert
      // ancestor.
      super.Error(message, source, isWarning, this, detail);
      return;
    }

    if (this.isFunctionCall) {
      super.Error(
        `Function call ${message}`,
        this.calledName,
        isWarning,
        this,
        detail,
      );
    } else {
      super.Error(
        `Divert ${message}`,
        this.writtenAt ?? source,
        isWarning,
        this,
        detail,
      );
    }
  }

  public override toString = (): string => {
    let returnString = "";
    if (this.target !== null) {
      returnString += this.target.toString();
    } else {
      return "-> [empty divert]";
    }

    if (this.isTunnel) {
      returnString += " ->";
    }
    if (this.isFunctionCall) {
      returnString += " ()";
    }

    return returnString;
  };

  public override OnResetRuntime(): void {
    this._generated = false;
    this._variableDivertName = null;
    this._isExternal = false;
    this.targetContent = null;
  }
}
