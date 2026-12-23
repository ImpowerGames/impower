import { Expression } from "./Expression";
import type { LibraryConstant } from "./LibraryConstant";
import type { Story } from "../Story";
import { asOrNull } from "../../../../../compiler/types/TypeAssertion";
import { ParsedObject } from "../Object";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import {
  ConstValue,
  NUM_FLOAT,
  Op,
} from "../../../../../program/ProgramInstructions";

// This class is named Number in the C# codebase
// but this conflict with the built-in Number class
export class NumberExpression extends Expression {
  public value: number | boolean;
  public subtype: "int" | "float" | "bool";
  public library: LibraryConstant | null = null;

  constructor(value: number | boolean, subtype: "int" | "float" | "bool") {
    super();

    // NaN is a legitimate float literal value — the `math.nan`
    // stdlib constant substitutes it at compile time (math.luau's
    // "math constants" section; serialization round-trips it via
    // luauNumberToString's "nan" spelling).
    if (typeof value === "number" || typeof value == "boolean") {
      this.value = value;
      this.subtype = subtype;
    } else {
      throw new Error("Unexpected object type in NumberExpression.");
    }
  }

  override get canFail(): boolean {
    return false;
  }

  override get typeName(): string {
    return "Number";
  }

  public isInt = (): boolean => this.subtype == "int";

  public isFloat = (): boolean => this.subtype == "float";

  public isBool = (): boolean => this.subtype == "bool";

  /** Nothing but the value it pushes. */
  public override PrepareIntoContainer(): void {
  }

  public override ResolveWith(context: Story): void {
    super.ResolveWith(context);
    this.library?.ResolveWith(context);
  }

  public override EmitExpression(emitter: ProgramEmitter): void {
    if (this.library) {
      this.library.Emit(emitter, () => this.emitConstant(emitter));
    } else {
      this.emitConstant(emitter);
    }
  }

  private emitConstant(emitter: ProgramEmitter): void {
    if (this.isBool()) {
      emitter.emit(
        Op.Const,
        0,
        this.value ? ConstValue.True : ConstValue.False,
      );
    } else if (
      this.isInt() &&
      (this.value as number) === ((this.value as number) | 0) &&
      // An instruction's operand holds no negative zero, which prints as
      // `-0`: it is a number of the table.
      !Object.is(this.value, -0)
    ) {
      emitter.emit(Op.Int, this.value as number);
    } else if (this.isInt() || this.isFloat()) {
      emitter.emit(
        Op.Num,
        emitter.number(this.value as number),
        0,
        this.isFloat() ? NUM_FLOAT : 0,
      );
    }
  }

  public override readonly toString = (): string => String(this.value);

  public override Equals(obj: ParsedObject): boolean {
    const numberExpression = asOrNull(obj, NumberExpression);
    if (!numberExpression) return false;

    return (
      numberExpression.subtype == this.subtype &&
      numberExpression.value == this.value
    );
  }
}
