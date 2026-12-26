import { Expression } from "./Expression";
import { NumberExpression } from "./NumberExpression";
import { asOrNull } from "../../../../../compiler/types/TypeAssertion";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { Op } from "../../../../../program/ProgramInstructions";

export class UnaryExpression extends Expression {
  get nativeNameForOp(): string {
    return UnaryExpression.NativeNameFor(this.op);
  }

  private static NativeNameFor(op: string): string {
    // Unary minus is aliased to `_` so it doesn't collide with binary
    // subtraction's `-`. The length operator `#` is aliased to `LEN` because
    // `#` is also a control-command name (BeginTag) in serialized JSON.
    // Every other source keyword (`not`, etc.) flows through verbatim, so
    // runtime errors and JSON output match what the user wrote.
    if (op === "-") {
      return "_";
    } else if (op === "#") {
      return "LEN";
    }

    return op;
  }

  public innerExpression: Expression;

  // Attempt to flatten inner expression immediately
  // e.g. convert (-(5)) into (-5)
  public static readonly WithInner = (
    inner: Expression,
    op: string,
  ): Expression => {
    const innerNumber = asOrNull(inner, NumberExpression);
    const folded = innerNumber && UnaryExpression.Fold(innerNumber, op);
    if (folded) {
      folded.library =
        innerNumber.library?.withOperator(UnaryExpression.NativeNameFor(op)) ??
        null;
      return folded;
    }

    return new UnaryExpression(inner, op);
  };

  private static Fold(
    innerNumber: NumberExpression,
    op: string,
  ): NumberExpression | null {
    if (op === "-") {
      if (innerNumber.isInt()) {
        return new NumberExpression(-innerNumber.value, "int");
      } else if (innerNumber.isFloat()) {
        return new NumberExpression(-innerNumber.value, "float");
      }
    } else if (op == "not") {
      // Lua truthiness: every number is truthy (only nil and false
      // are falsy), so `not <number literal>` always folds to false.
      // Folding `not 0` to true here would bake ink truthiness into
      // the bytecode and contradict the runtime's Lua-correct `not`
      // (NativeFunctionCall's special case). basic.luau line 86's
      // section relies on 0 being truthy.
      if (innerNumber.isInt() || innerNumber.isFloat()) {
        return new NumberExpression(false, "bool");
      } else if (innerNumber.isBool()) {
        return new NumberExpression(!innerNumber.value, "bool");
      }
    }
    return null;
  }

  constructor(
    inner: Expression,
    public readonly op: string,
  ) {
    super();

    this.innerExpression = this.AddContent(inner) as Expression;
  }

  override get typeName(): string {
    return "UnaryExpression";
  }

  public override PrepareIntoContainer(): void {
    this.innerExpression.PrepareIntoContainer();
  }

  public override EmitExpression(emitter: ProgramEmitter): void {
    emitter.emitObject(this.innerExpression);
    emitter.emit(Op.Native, emitter.string(this.nativeNameForOp), 1);
  }

  public override readonly toString = (): string =>
    this.nativeNameForOp + this.innerExpression;
}
