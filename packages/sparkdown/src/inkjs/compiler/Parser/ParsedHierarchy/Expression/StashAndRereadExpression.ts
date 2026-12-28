import { Expression } from "./Expression";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { Op, SET_DECLARE } from "../../../../../program/ProgramInstructions";

// Evaluate `inner` ONCE, stash the result in a temp, and leave the
// temp's value on the eval stack. Companion reads elsewhere in the
// same generated expression reference the temp by name instead of
// re-lowering `inner` — Lua's "the receiver is evaluated exactly
// once" rule for method calls (`a:add(10):add(20)` must not run
// `add(10)` twice just because the chain link needs the receiver for
// both the method lookup AND the threaded `self` argument —
// calls.luau line 47).
//
// The temp write uses the same runtime `VariableAssignment` op that
// binds function parameters, so re-executing the expression (loops,
// recursion) simply rebinds the temp in the current frame. The stash
// MUST generate before any companion read — for a colon call's
// `CallValueExpression` that means riding in the first generated
// arg (a method's args generate before the target expression).
export class StashAndRereadExpression extends Expression {
  public readonly innerExpression: Expression;

  constructor(
    inner: Expression,
    public readonly tempName: string,
  ) {
    super();
    this.innerExpression = this.AddContent(inner) as Expression;
  }

  override get typeName(): string {
    return "StashAndReread";
  }

  public override PrepareIntoContainer(): void {
    this.innerExpression.PrepareIntoContainer();
  }

  public override EmitExpression(emitter: ProgramEmitter): void {
    const name = emitter.variable(this.tempName);
    emitter.emitObject(this.innerExpression);
    emitter.emit(Op.SetVar, name, 0, SET_DECLARE);
    emitter.emit(Op.GetVar, name);
  }

  public override readonly toString = (): string =>
    `(${this.tempName} = ${this.innerExpression})`;
}

// A companion read of a `StashAndRereadExpression` temp. The stash binds
// the temp only at runtime, so a parsed `VariableReference` to it would
// fail compile-time name resolution and warn about a name the author never
// wrote. This read emits the runtime reference directly. Like the stash, it
// holds the name as a plain `tempName` string, which the compiler's
// synthetic-name pass renames in lockstep with the stash.
export class StashedTempReadExpression extends Expression {
  constructor(public readonly tempName: string) {
    super();
  }

  override get typeName(): string {
    return "StashedTempRead";
  }

  /** Nothing but the read it pushes. */
  public override PrepareIntoContainer(): void {
  }

  public override EmitExpression(emitter: ProgramEmitter): void {
    emitter.emit(Op.GetVar, emitter.variable(this.tempName));
  }

  public override readonly toString = (): string => this.tempName;
}
