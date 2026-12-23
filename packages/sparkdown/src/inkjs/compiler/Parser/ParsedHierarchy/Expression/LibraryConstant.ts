import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { ConstValue, JUMP_LUAU, Op } from "../../../../../program/ProgramInstructions";
import type { Story } from "../Story";

export class LibraryConstant {
  private _reads: "constant" | "assigned" | "declared" = "constant";

  constructor(
    public readonly path: readonly string[],
    private readonly _operators: readonly string[] = [],
  ) {}

  withOperator(nativeName: string): LibraryConstant {
    return new LibraryConstant(this.path, [...this._operators, nativeName]);
  }

  ResolveWith(story: Story): void {
    const name = this.path[0]!;
    if (story.variableDeclarations.get(name)?.isGlobalDeclaration) {
      this._reads = "declared";
    } else {
      this._reads = story.assignsGlobally(name) ? "assigned" : "constant";
    }
  }

  get resolutionKey(): string | null {
    return this._reads === "constant"
      ? null
      : `library:${this.path.join(".")}:${this._reads}`;
  }

  Emit(emitter: ProgramEmitter, emitConstant: () => void): void {
    const key = this.resolutionKey;
    if (key === null) {
      emitConstant();
      return;
    }
    emitter.recordResolution(key);
    if (this._reads === "declared") {
      this.emitRead(emitter);
      return;
    }
    emitter.emit(Op.GetVar, emitter.variable(this.path[0]!));
    emitter.emit(Op.Const, 0, ConstValue.Nil);
    emitter.emit(Op.Native, emitter.string("=="), 2);
    const assigned = emitter.jump(Op.JumpIfFalse, JUMP_LUAU);
    emitConstant();
    const end = emitter.jump(Op.Jump);
    emitter.bind(assigned);
    this.emitRead(emitter);
    emitter.bind(end);
  }

  private emitRead(emitter: ProgramEmitter): void {
    emitter.emit(Op.GetVar, emitter.variable(this.path.join(".")));
    for (const operator of this._operators) {
      emitter.emit(Op.Native, emitter.string(operator), 1);
    }
  }
}
