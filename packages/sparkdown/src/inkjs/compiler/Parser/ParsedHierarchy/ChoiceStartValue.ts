import type { ProgramEmitter } from "../../../../program/ProgramEmitter";
import { ConstValue, Op, SET_DECLARE, STRING_RUNS } from "../../../../program/ProgramInstructions";
import { ContentList } from "./ContentList";
import { Expression } from "./Expression/Expression";
import { ParsedObject } from "./Object";
import { LegacyTag } from "./Tag";

export const tagsWrittenBy = (obj: ParsedObject): LegacyTag[] => {
  if (obj instanceof LegacyTag) return [obj];
  if (obj instanceof Expression) return [];
  return (obj.content ?? []).flatMap(tagsWrittenBy);
};

export class ChoiceStartValue extends ContentList {
  protected _local = -1;
  protected _tags: LegacyTag[] = [];

  constructor(
    objects: ParsedObject[],
    public readonly inTag: boolean,
  ) {
    super(objects);
  }

  override get typeName(): string {
    return "ChoiceStartValue";
  }

  public override EmitProgram(emitter: ProgramEmitter): void {
    this._tags = tagsWrittenBy(this);
    for (const tag of this._tags) {
      tag.writtenLocal = emitter.temporary();
      emitter.emit(Op.Const, 0, ConstValue.False);
      emitter.emit(Op.SetVar, tag.writtenLocal, 0, SET_DECLARE);
    }
    this._local = emitter.temporary();
    emitter.emit(Op.BeginString);
    super.EmitProgram(emitter);
    emitter.emit(Op.EndString, 0, 0, this.inTag ? 0 : STRING_RUNS);
    emitter.emit(Op.SetVar, this._local, 0, SET_DECLARE);
    this.emitText(emitter);
  }

  public emitRead(emitter: ProgramEmitter): void {
    if (this._local < 0) {
      emitter.unsupported("a chosen line before its choice's start text");
    }
    for (const tag of this._tags) {
      emitter.emit(Op.GetVar, tag.writtenLocal!);
      const skip = emitter.jump(Op.JumpIfFalse);
      tag.emitTag(emitter);
      emitter.bind(skip);
    }
    this.emitText(emitter);
  }

  protected emitText(emitter: ProgramEmitter): void {
    emitter.emit(Op.GetVar, this._local);
    emitter.emit(Op.Out);
  }
}

export class ChoiceStartValueRead extends ParsedObject {
  constructor(public readonly value: ChoiceStartValue) {
    super();
  }

  override get typeName(): string {
    return "ChoiceStartValueRead";
  }

  protected override Prepare(): boolean {
    return true;
  }

  public override EmitProgram(emitter: ProgramEmitter): void {
    this.value.emitRead(emitter);
  }
}
