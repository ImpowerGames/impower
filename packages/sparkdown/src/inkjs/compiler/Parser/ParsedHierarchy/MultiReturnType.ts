import { Expression } from "./Expression/Expression";
import { ParsedObject } from "./Object";
import type { ProgramEmitter } from "../../../../program/ProgramEmitter";
import { Op } from "../../../../program/ProgramInstructions";

// Lua/Luau multi-return: `return a, b, c`.
//
// Emits the bytecode for each sub-expression in order (each pushes
// one value onto the eval stack), then a `Pack` instruction that pops N
// and pushes one `MultiValue` wrapping them, then `Return` to exit the
// call frame leaving the MultiValue as the return.
//
// Single-expression returns continue to use `ReturnType` — there's no
// need to wrap a single value in a MultiValue. Multi-target callers
// (`local a, b = f()`) use `Unpack` to redistribute; single-target
// callers (`local x = f()`) auto-unwrap MultiValue → first inner value
// in the runtime's `VariableAssignment` handler.
export class MultiReturnType extends ParsedObject {
  public expressions: Expression[];
  public refused = false;

  constructor(expressions: Expression[]) {
    super();
    this.expressions = expressions.map(
      (e) => this.AddContent(e) as Expression,
    );
  }

  override get typeName(): string {
    return "MultiReturnType";
  }

  // The values, packed into one multiple value, then `Return`.
  public override EmitProgram(emitter: ProgramEmitter): void {
    if (this.refused) return;
    for (const expr of this.expressions) {
      emitter.emitObject(expr);
    }
    emitter.emit(Op.Pack, this.expressions.length);
    emitter.emit(Op.Return);
  }

  protected override Prepare(): boolean {
    for (const expr of this.expressions) {
      expr.prepare();
    }
    return true;
  }
}
