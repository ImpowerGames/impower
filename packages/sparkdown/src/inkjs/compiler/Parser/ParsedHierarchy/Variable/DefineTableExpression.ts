import { Expression } from "../Expression/Expression";
import type { VariableAssignment } from "./VariableAssignment";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { KEEP_OR, Op } from "../../../../../program/ProgramInstructions";

export class DefineTableExpression extends Expression {
  public readonly keptTables: Expression | null;
  public readonly writtenKey: Expression | null;

  constructor(
    public readonly declaration: VariableAssignment,
    unless: { kept: Expression; key: Expression } | null = null,
  ) {
    super();
    this.keptTables = unless ? (this.AddContent(unless.kept) as Expression) : null;
    this.writtenKey = unless ? (this.AddContent(unless.key) as Expression) : null;
  }

  override get typeName(): string {
    return "DefineTableExpression";
  }

  public override PrepareIntoContainer(): void {
    this.keptTables?.PrepareIntoContainer();
    this.writtenKey?.PrepareIntoContainer();
  }

  public override EmitExpression(emitter: ProgramEmitter): void {
    if (!this.keptTables || !this.writtenKey) return this.emitTable(emitter);
    emitter.emitObject(this.keptTables);
    emitter.emitObject(this.writtenKey);
    emitter.emit(Op.Index);
    const kept = emitter.jump(Op.JumpIfKeep, KEEP_OR);
    this.emitTable(emitter);
    emitter.bind(kept);
  }

  private emitTable(emitter: ProgramEmitter): void {
    emitter.emit(Op.GetVar, emitter.variable("_G"));
    emitter.emit(Op.Str, emitter.string(this.declaration.variableName));
    emitter.emit(Op.Index);
  }

  public override readonly toString = (): string => `_G[${this.declaration.variableName}]`;
}
