import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { ConstValue, JUMP_LUAU, Op } from "../../../../../program/ProgramInstructions";
import { isStateAwareStdLib } from "../../../../../program/stdlib/StdLibSignatures";
import { placedPath } from "../../../../../program/localPlaces";
import type { Story } from "../Story";

export function emitMembers(
  emitter: ProgramEmitter,
  variable: number,
  members: readonly string[],
): void {
  emitter.emit(Op.GetVar, variable);
  for (const member of members) {
    emitter.emit(Op.Str, emitter.string(member));
    emitter.emit(Op.Index);
  }
}

export function emitUnlessReplaced(
  emitter: ProgramEmitter,
  library: number,
  emitBuiltin: () => void,
  emitReplacement: () => void,
): void {
  emitter.emit(Op.GetVar, library);
  emitter.emit(Op.Const, 0, ConstValue.Nil);
  emitter.emit(Op.Native, emitter.string("=="), 2);
  const replaced = emitter.jump(Op.JumpIfFalse, JUMP_LUAU);
  emitBuiltin();
  const end = emitter.jump(Op.Jump);
  emitter.bind(replaced);
  emitReplacement();
  emitter.bind(end);
}

export function emitLibraryMember(
  emitter: ProgramEmitter,
  [library, ...members]: readonly string[],
  place: string,
  emitBuiltin: () => void,
  emitOperators: () => void = () => {},
): void {
  const variable = emitter.variable(`${library}${place}`);
  emitUnlessReplaced(emitter, variable, emitBuiltin, () => {
    emitMembers(emitter, variable, members);
    emitOperators();
  });
}

export class LibraryConstant {
  private _hidden = false;

  constructor(
    public readonly path: readonly string[],
    private readonly _mayReadLocal: boolean = false,
    private readonly _operators: readonly string[] = [],
    private readonly _place: string = "",
  ) {}

  withOperator(nativeName: string): LibraryConstant {
    return new LibraryConstant(this.path, this._mayReadLocal, [...this._operators, nativeName], this._place);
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
    return this._hidden ? `library:${placedPath(this.path, this._place)}` : null;
  }

  Emit(emitter: ProgramEmitter, emitConstant: () => void): void {
    const key = this.resolutionKey;
    if (key === null) {
      emitConstant();
      return;
    }
    emitter.recordResolution(key);
    emitLibraryMember(emitter, this.path, this._place, emitConstant, () => {
      for (const operator of this._operators) {
        const op = isStateAwareStdLib(operator) ? Op.CallStd : Op.Native;
        emitter.emit(op, emitter.string(operator), 1);
      }
    });
  }
}
