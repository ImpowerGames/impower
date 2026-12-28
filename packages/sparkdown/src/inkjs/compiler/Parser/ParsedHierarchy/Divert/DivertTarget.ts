import { BinaryExpression } from "../Expression/BinaryExpression";
import { Conditional } from "../Conditional/Conditional";
import { ConditionalSingleBranch } from "../Conditional/ConditionalSingleBranch";
import { ParsedObject } from "../Object";
import { Divert } from "./Divert";
import { CallValueExpression } from "../Expression/CallValueExpression";
import { Expression } from "../Expression/Expression";
import { FlowBase } from "../Flow/FlowBase";
import { FunctionCall } from "../FunctionCall";
import { Identifier } from "../Identifier";
import { MultipleConditionExpression } from "../Expression/MultipleConditionExpression";
import { Story } from "../Story";
import { VariableReference } from "../Variable/VariableReference";
import { asOrNull } from "../../../../../compiler/types/TypeAssertion";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { VARIABLE_TARGET } from "../../../../../compiler/story/unsupportedConstructMessage";
import { Op } from "../../../../../program/ProgramInstructions";

export class DivertTarget extends Expression {
  // Whether the target was prepared since its last `ResetRuntime`.
  private _preparedTarget = false;

  public divert: Divert;

  // Set when the lowerer made this target to hold a function as a value (an
  // anonymous function, a closure, a nested function named as a value) rather
  // than from an authored `-> target`. A function value is meant to be stored,
  // passed and called, so the misuse hint below does not apply to it.
  public isFunctionValue: boolean;

  public isRefusedValue = false;

  constructor(divert: Divert, isFunctionValue = false) {
    super();

    this.divert = this.AddContent(divert) as Divert;
    this.isFunctionValue = isFunctionValue;
  }

  override get canFail(): boolean {
    return false;
  }

  override get typeName(): string {
    return "DivertTarget";
  }

  // A function held as a value: `Sym` of its symbol, whose facts (its kind,
  // and a function's parameters) are recorded, so the chunk is emitted again
  // when the target changes what it is. A scene, a branch or a label held as
  // a value, or a target the compile found nothing for: `Sym` of the symbol
  // its divert would jump to, as a jump names it (`Divert.EmitJump`). A
  // variable written after `->`, which the compile reports, is not emitted.
  public override EmitExpression(emitter: ProgramEmitter): void {
    const target = this.divert.targetContent;
    const flow = asOrNull(target, FlowBase);
    if (flow?.isFunction) {
      const symbol = emitter.functionSymbol(flow);
      emitter.reference(symbol);
      emitter.emit(Op.Sym, symbol);
      return;
    }
    if (this.divert.variableDivertName != null) {
      emitter.unsupported(VARIABLE_TARGET);
    }
    const key = this.divert.programJumpKey;
    if (key !== null) {
      emitter.recordResolution(key);
    }
    const symbol = emitter.targetSymbol(target, this.divert.writtenTargetName);
    emitter.referenceTarget(symbol);
    emitter.emit(Op.Sym, symbol);
  }

  /** Its divert prepared, on every call. A divert to DONE or END is not a
   *  value; resolution reports it on the target (`ResolveWith`, #1703). */
  public override PrepareIntoContainer(): void {
    this.divert.PrepareUncached();
    this._preparedTarget = true;
  }

  /** Where this target's diagnostics are reported: the target's name, as the
   *  divert places `target not found` (#1703, #1715). The target holds no
   *  position of its own, so reported on itself a diagnostic would land at
   *  line 0 column 0 at the top level or, in a scene, be dropped with the
   *  scene's position. */
  get targetName(): ParsedObject | Identifier {
    const path = this.divert.pathIdentifiers;
    return path && path.length > 0 ? new Identifier(...path) : this;
  }

  get isReportedByCount(): boolean {
    return this.parent instanceof FunctionCall && this.parent.reportsTarget(this);
  }

  get isReportedByHolder(): boolean {
    return this.isRefusedValue || this.isReportedByCount;
  }

  public override ResolveWith(context: Story): void {
    super.ResolveWith(context);

    if (this.isRefusedValue) {
      return;
    }

    if (this.divert.isDone || this.divert.isEnd) {
      if (!this.isReportedByCount) {
        this.Error(
          `Can't use '-> DONE' or '-> END' as variable divert targets`,
          this.targetName,
        );
      }

      return;
    }

    let usageContext: ParsedObject | null = this;
    while (usageContext && usageContext instanceof Expression) {
      let badUsage: boolean = false;
      let foundUsage: boolean = false;

      const usageParent: any = (usageContext as Expression).parent;
      if (usageParent instanceof BinaryExpression) {
        // Only allowed to compare for equality

        const binaryExprParent = usageParent;
        if (
          binaryExprParent.opName !== "==" &&
          binaryExprParent.opName !== "!="
        ) {
          badUsage = true;
        } else {
          if (
            !(
              binaryExprParent.leftExpression instanceof DivertTarget ||
              binaryExprParent.leftExpression instanceof VariableReference
            )
          ) {
            badUsage = true;
          } else if (
            !(
              binaryExprParent.rightExpression instanceof DivertTarget ||
              binaryExprParent.rightExpression instanceof VariableReference
            )
          ) {
            badUsage = true;
          }
        }

        foundUsage = true;
      } else if (usageParent instanceof FunctionCall) {
        const funcCall = usageParent;
        if (
          !funcCall.isTurnsSince &&
          !funcCall.isReadCount &&
          !funcCall.readsScriptValue
        ) {
          badUsage = true;
        }

        foundUsage = true;
      } else if (usageParent instanceof CallValueExpression) {
        badUsage = !usageParent.args.includes(usageContext);
        foundUsage = true;
      } else if (usageParent instanceof Expression) {
        badUsage = true;
        foundUsage = true;
      } else if (usageParent instanceof MultipleConditionExpression) {
        badUsage = true;
        foundUsage = true;
      } else if (
        usageParent instanceof Conditional ||
        usageParent instanceof ConditionalSingleBranch
      ) {
        badUsage = true;
        foundUsage = true;
      }

      if (badUsage && !this.isFunctionValue && this.divert.targetContent !== null) {
        // Luau-superset semantics: an authored `-> target` used as a
        // value in a non-call expression is only a hint that the user
        // forgot the `()`, so it is a warning rather than an error.
        this.Error(
          `Can't use a divert target like that. Did you intend to call \`${this.divert.target}\` as a function: \`likeThis()\`, or check the read count: \`likeThis\`, with no arrows?`,
          this.targetName,
          true,
        );
      }

      if (foundUsage) {
        break;
      }

      usageContext = usageParent;
    }

    // Example ink for this case:
    //
    //     var x = -> blah
    //
    // ...which means that "blah" is expected to be a literal stitch target rather
    // than a variable name. We can't really intelligently recover from this (e.g. if blah happens to
    // contain a divert target itself) since really we should be generating a variable reference
    // rather than a concrete DivertTarget, so we list it as an error.
    if (!this._preparedTarget) {
      throw new Error();
    }
    if (
      this.divert.variableDivertName != null &&
      !this.isReportedByCount &&
      !this.divert.missesFlowForBuiltin(context)
    ) {
      if (!this.divert.target) {
        throw new Error();
      }

      this.Error(
        `Since \`${this.divert.target.dotSeparatedComponents}\` is a variable, it shouldn't be preceded by '->' here.`,
        this.targetName,
      );
    }

    // The program pushes the target's symbol (`EmitExpression`), and counts
    // every counted symbol.
    let targetContent = this.divert.targetContent;
    if (targetContent !== null) {
      // Unfortunately not possible:
      // https://github.com/inkle/ink/issues/538
      //
      // var func = -> double
      //
      // === function double(ref x)
      //    ~ x = x * 2
      //
      // Because when generating the parameters for a function
      // to be called, it needs to know ahead of time when
      // compiling whether to pass a variable reference or value.
      //
      let targetFlow = asOrNull(targetContent, FlowBase);
      if (targetFlow != null && targetFlow.args !== null) {
        for (const arg of targetFlow.args) {
          if (arg.isByReference) {
            this.Error(
              `Can't store a divert target to a knot or function that has by-reference arguments (\`${targetFlow.identifier}\` has \`ref ${arg.identifier}\`).`,
              this.targetName,
            );
          }
        }
      }
    }
  }

  // Equals override necessary in order to check for const multiple definition equality
  public override readonly Equals = (obj: ParsedObject): boolean => {
    const otherDivTarget = asOrNull(obj, DivertTarget);
    if (
      !otherDivTarget ||
      !this.divert.target ||
      !otherDivTarget.divert.target
    ) {
      return false;
    }

    const targetStr = this.divert.target.dotSeparatedComponents;
    const otherTargetStr = otherDivTarget.divert.target.dotSeparatedComponents;

    return targetStr === otherTargetStr;
  };

  override OnResetRuntime(): void {
    this._preparedTarget = false;
  }
}
