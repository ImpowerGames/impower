import { Expression } from "./Expression";
import { ParsedObject } from "../Object";
import { DivertTarget } from "../Divert/DivertTarget";
import { VariablePointerExpression } from "./VariablePointerExpression";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { Op } from "../../../../../program/ProgramInstructions";

export class ClosureExpression extends Expression {
  constructor(
    public readonly fn: DivertTarget,
    public readonly captures: readonly VariablePointerExpression[],
    public readonly userArity: number,
  ) {
    super();
    this.AddContent(fn);
    for (const capture of captures) {
      this.AddContent(capture);
    }
  }

  override get canFail(): boolean {
    return false;
  }

  override get typeName(): string {
    return "Closure";
  }

  public override PrepareIntoContainer(): void {
    this.fn.PrepareIntoContainer();
    for (const capture of this.captures) {
      capture.PrepareIntoContainer();
    }
  }

  public override EmitExpression(emitter: ProgramEmitter): void {
    emitter.emitObject(this.fn);
    for (const capture of this.captures) {
      emitter.emitObject(capture);
    }
    emitter.emit(Op.MakeClosure, this.captures.length, this.userArity);
  }

  public override readonly toString = (): string =>
    `closure(${this.fn.toString()}, [${this.captures.map((c) => c.toString()).join(", ")}], ${this.userArity})`;

  public override Equals(obj: ParsedObject): boolean {
    return (
      obj instanceof ClosureExpression &&
      obj.userArity === this.userArity &&
      obj.fn.Equals(this.fn) &&
      obj.captures.length === this.captures.length &&
      obj.captures.every((capture, i) => capture.Equals(this.captures[i]!))
    );
  }
}
