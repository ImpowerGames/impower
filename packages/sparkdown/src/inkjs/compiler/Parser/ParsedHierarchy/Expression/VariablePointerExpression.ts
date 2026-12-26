import { Expression } from "./Expression";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { Op, ROOT_GLOBAL } from "../../../../../program/ProgramInstructions";
import type { Identifier } from "../Identifier";
import type { Story } from "../Story";
import { reportUndeclaredCapture } from "../Variable/capturedNames";

// A parsed expression that, when emitted into a runtime container,
// produces a `VariablePointerValue` for the named variable.
//
// This is the closure-capture primitive — it lets us put a live
// reference to an outer-scope variable into a closure's
// `__closure_upvals` object, instead of a snapshot value. When the
// outer frame later pops, the pointer is "closed" (the value is
// snapshotted into `closedValue`) so the closure can still read and
// write through it after its lexical parent is gone.
//
// Same wire-format as the by-reference function-argument capture that
// `Divert.ts` emits — both add a `VariablePointerValue(name)` to the
// container and rely on the runtime to canonicalize it. We give it a
// dedicated parsed class so the closure-build lowering can use it as
// an Expression (slottable into `ObjectExpressionEntry.value`).
export class VariablePointerExpression extends Expression {
  constructor(
    public readonly variableName: string,
    public readonly isGlobal = false,
    public readonly capturedAt: readonly Identifier[] = [],
  ) {
    super();
  }

  override get typeName(): string {
    return "VariablePointerExpression";
  }

  /** Nothing but the pointer it pushes. */
  public override PrepareIntoContainer(): void {
  }

  public override ResolveWith(context: Story): void {
    super.ResolveWith(context);
    reportUndeclaredCapture(this.variableName, this.capturedAt, this, context);
  }

  public override EmitExpression(emitter: ProgramEmitter): void {
    emitter.emit(Op.VarPtr, emitter.variable(this.variableName), 0, this.isGlobal ? ROOT_GLOBAL : 0);
  }

  public override readonly toString = (): string => `&${this.variableName}`;
}
