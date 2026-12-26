import { Expression } from "./Expression";
import type { LibraryConstant } from "./LibraryConstant";
import type { Story } from "../Story";
import { ParsedObject } from "../Object";
import { Text } from "../Text";
import { asOrNull } from "../../../../../compiler/types/TypeAssertion";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { Op } from "../../../../../program/ProgramInstructions";
import { joinBytes, textBytes } from "../../../../../program/luauBytes";

export class StringExpression extends Expression {
  public library: LibraryConstant | null = null;

  get isSingleString() {
    if (this.content.length !== 1) {
      return false;
    }

    const c = this.content[0];
    if (!(c instanceof Text)) {
      return false;
    }

    return true;
  }

  constructor(content: ParsedObject[]) {
    super();

    this.AddContent(content);
  }

  get bytes(): Uint8Array | null {
    const parts = this.content;
    if (!parts.every((c) => c instanceof Text) || !parts.some((c) => c.bytes)) {
      return null;
    }
    return joinBytes((parts as Text[]).map((c) => c.bytes ?? textBytes(c.text)));
  }

  override get canFail(): boolean {
    return !this.content.every((c) => c instanceof Text);
  }

  override get typeName(): string {
    return "String";
  }

  public override PrepareIntoContainer(): void {
    for (const c of this.content) {
      c.prepare();
    }
  }

  public override ResolveWith(context: Story): void {
    super.ResolveWith(context);
    this.library?.ResolveWith(context);
  }

  // A string of text alone is the text its pieces join to, so it is one
  // pushed string: the capture the runtime objects build it in writes its
  // pieces to the output raw and joins them. A string that interpolates is
  // that capture: its text written, each interpolated expression's value
  // written by the `Out` its output ends with, and the joined text pushed
  // when the capture closes.
  public override EmitExpression(emitter: ProgramEmitter): void {
    if (this.library) {
      this.library.Emit(emitter, () => this.emitString(emitter));
    } else {
      this.emitString(emitter);
    }
  }

  private emitString(emitter: ProgramEmitter): void {
    if (this.content.every((c) => c instanceof Text)) {
      const parts = this.content as Text[];
      let text = "";
      for (const c of parts) {
        if (c.isCompilerNamed) {
          emitter.recordRead(c.text);
        }
        text += c.text;
      }
      const bytes = this.bytes;
      emitter.emit(Op.Str, bytes ? emitter.bytes(bytes) : emitter.string(text));
      return;
    }
    emitter.emit(Op.BeginString);
    for (const c of this.content) {
      if (c instanceof Text && c.isCompilerNamed) {
        emitter.recordRead(c.text);
      }
      emitter.emitObject(c);
    }
    emitter.emit(Op.EndString);
  }

  public override readonly toString = (): string => {
    let sb = "";
    for (const c of this.content) {
      sb += c;
    }

    return sb;
  };

  // Equals override necessary in order to check for const multiple definition equality
  public override Equals(obj: ParsedObject): boolean {
    const otherStr = asOrNull(obj, StringExpression);
    if (otherStr === null) {
      return false;
    }

    // Can only compare direct equality on single strings rather than
    // complex string expressions that contain dynamic logic
    if (!this.isSingleString || !otherStr.isSingleString) {
      return false;
    }

    const thisTxt = this.toString();
    const otherTxt = otherStr.toString();
    const thisBytes = this.bytes;
    const otherBytes = otherStr.bytes;
    return (
      thisTxt === otherTxt &&
      (thisBytes === null || otherBytes === null
        ? thisBytes === otherBytes
        : thisBytes.every((byte, i) => byte === otherBytes[i]))
    );
  }
}
