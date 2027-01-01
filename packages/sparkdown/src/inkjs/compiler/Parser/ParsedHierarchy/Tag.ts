import { ParsedObject } from "./Object";
import type { ProgramEmitter } from "../../../../program/ProgramEmitter";
import { ConstValue, Op } from "../../../../program/ProgramInstructions";

export class Tag extends ParsedObject {
  public isStart: boolean;
  public inChoice: boolean;

  constructor(isStart: boolean, inChoice: boolean = false) {
    super();
    this.isStart = isStart;
    this.inChoice = inChoice;
  }
  override get typeName(): string {
    return "Tag";
  }
  /** Nothing but the marker it writes. */
  protected override Prepare(): boolean {
    return true;
  }

  public override EmitProgram(emitter: ProgramEmitter): void {
    emitter.emit(this.isStart ? Op.BeginTag : Op.EndTag);
  }

  public override readonly toString = () => {
    if (this.isStart) {
      return "#StartTag";
    } else {
      return "#EndTag";
    }
  };
}

import { Wrap } from "./Wrap";
export class LegacyTag extends Wrap {
  public writtenLocal: number | null = null;
  public offered = false;

  constructor(public readonly text: string) {
    super({ kind: "tag", text });
  }

  public emitTag(emitter: ProgramEmitter): void {
    super.EmitProgram(emitter);
  }

  public override EmitProgram(emitter: ProgramEmitter): void {
    if (this.offered) {
      emitter.emit(Op.BeginTag);
      emitter.emit(Op.Text, emitter.string(this.text));
      emitter.emit(Op.EndTag);
    } else {
      this.emitTag(emitter);
    }
    if (this.writtenLocal !== null) {
      emitter.emit(Op.Const, 0, ConstValue.True);
      emitter.emit(Op.SetVar, this.writtenLocal);
    }
  }

  override get typeName(): string {
    return "Tag";
  }
}
