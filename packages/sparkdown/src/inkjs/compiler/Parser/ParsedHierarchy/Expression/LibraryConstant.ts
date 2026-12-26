import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { ConstValue, JUMP_LUAU, Op } from "../../../../../program/ProgramInstructions";
import { isStateAwareStdLib } from "../../../../../program/stdlib/StdLibSignatures";
import type { Story } from "../Story";

export function emitMemberRead(
  emitter: ProgramEmitter,
  [library, ...members]: readonly string[],
): void {
  emitter.emit(Op.GetVar, emitter.variable(library!));
  for (const member of members) {
    emitter.emit(Op.Str, emitter.string(member));
    emitter.emit(Op.Index);
  }
}

export function emitLibraryMember(
  emitter: ProgramEmitter,
  path: readonly string[],
  emitBuiltin: () => void,
  emitOperators: () => void = () => {},
): void {
  emitter.emit(Op.GetVar, emitter.variable(path[0]!));
  emitter.emit(Op.Const, 0, ConstValue.Nil);
  emitter.emit(Op.Native, emitter.string("=="), 2);
  const replaced = emitter.jump(Op.JumpIfFalse, JUMP_LUAU);
  emitBuiltin();
  const end = emitter.jump(Op.Jump);
  emitter.bind(replaced);
  emitMemberRead(emitter, path);
  emitOperators();
  emitter.bind(end);
}

export class LibraryConstant {
  private _hidden = false;

  constructor(
    public readonly path: readonly string[],
    private readonly _mayReadLocal: boolean = false,
    private readonly _operators: readonly string[] = [],
  ) {}

  withOperator(nativeName: string): LibraryConstant {
    return new LibraryConstant(this.path, this._mayReadLocal, [...this._operators, nativeName]);
  }

  get library(): string {
    return this.path[0]!;
  }

  get hidden(): boolean {
    return this._hidden;
  }

  ResolveWith(story: Story): void {
    this._hidden = this._mayReadLocal || story.HidesLibrary(this.library);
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
    emitLibraryMember(emitter, this.path, emitConstant, () => {
      for (const operator of this._operators) {
        const op = isStateAwareStdLib(operator) ? Op.CallStd : Op.Native;
        emitter.emit(op, emitter.string(operator), 1);
      }
    });
  }
}
