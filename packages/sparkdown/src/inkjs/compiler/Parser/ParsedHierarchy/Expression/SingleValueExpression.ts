import { Expression } from "./Expression";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { Op } from "../../../../../program/ProgramInstructions";

// Lua's parenthesized-expression adjustment: `(expr)` always
// evaluates to exactly ONE value. A multi-return call truncates to
// its first value and a no-value call adjusts to nil —
// `pack(ret2(f()), (ret2(f())))` packs {1, 1}, NOT {1, 1, 2}
// (calls.luau line 210).
export class SingleValueExpression extends Expression {
  public readonly innerExpression: Expression;

  constructor(inner: Expression) {
    super();
    this.innerExpression = this.AddContent(inner) as Expression;
  }

  override get canFail(): boolean {
    return this.innerExpression.canFail;
  }

  override get typeName(): string {
    return "SingleValue";
  }

  public override PrepareIntoContainer(): void {
    this.innerExpression.PrepareIntoContainer();
  }

  public override EmitExpression(emitter: ProgramEmitter): void {
    emitter.emitObject(this.innerExpression);
    if (!this.innerExpression.yieldsOneValue) {
      emitter.emit(Op.Unpack, 1);
    }
  }

  public override readonly toString = (): string => `(${this.innerExpression})`;
}
