import { Expression } from "../Expression/Expression";
import type { VariableAssignment } from "./VariableAssignment";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { Op } from "../../../../../program/ProgramInstructions";

export class DefineTableExpression extends Expression {
  constructor(public readonly declaration: VariableAssignment) {
    super();
  }

  override get typeName(): string {
    return "DefineTableExpression";
  }

  public override PrepareIntoContainer(): void {}

  public override EmitExpression(emitter: ProgramEmitter): void {
    emitter.emit(Op.GetVar, emitter.variable("_G"));
    emitter.emit(Op.Str, emitter.string(this.declaration.variableName));
    emitter.emit(Op.Index);
  }

  public override readonly toString = (): string => `_G[${this.declaration.variableName}]`;
}
