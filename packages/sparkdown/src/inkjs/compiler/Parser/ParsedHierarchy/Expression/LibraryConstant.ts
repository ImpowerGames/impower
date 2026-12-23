import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { ConstValue, JUMP_LUAU, Op } from "../../../../../program/ProgramInstructions";
import type { Story } from "../Story";

export class LibraryConstant {
  private _hidden = false;

  constructor(
    public readonly path: readonly string[],
    private readonly _operators: readonly string[] = [],
  ) {}

  withOperator(nativeName: string): LibraryConstant {
    return new LibraryConstant(this.path, [...this._operators, nativeName]);
  }

  get library(): string {
    return this.path[0]!;
  }

  ResolveWith(story: Story): void {
    this._hidden =
      !!story.variableDeclarations.get(this.library)?.isGlobalDeclaration ||
      story.assignsGlobally(this.library);
  }

  get resolutionKey(): string | null {
    return this._hidden ? `library:${this.path.join(".")}` : null;
  }

  Emit(emitter: ProgramEmitter, emitConstant: () => void): void {
    const key = this.resolutionKey;
    if (key === null) {
      emitConstant();
      return;
    }
    emitter.recordResolution(key);
    emitter.emit(Op.GetVar, emitter.variable(this.library));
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
