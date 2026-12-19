import { appendPart, type CompiledDirective, type StoryPart } from "../../../display/storyParts";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import type { ProgramEmitter } from "../../../program/ProgramEmitter";
import { Op, RunKind, STRING_RUNS } from "../../../program/ProgramInstructions";
import type { PartPiece } from "./displaySpans";

export type PartMarker =
  | Exclude<StoryPart, { kind: "text" }>
  | { readonly kind: "directiveOpen"; readonly directive: CompiledDirective }
  | "directiveClose"
  | "valueOpen"
  | "valueClose";

export class PartObject extends ParsedObject {
  constructor(public readonly part: PartMarker) {
    super();
  }

  override get typeName(): string {
    return "Run";
  }

  protected override Prepare(): boolean {
    return true;
  }

  public override EmitProgram(emitter: ProgramEmitter): void {
    const run = this.part;
    if (run === "valueOpen") {
      emitter.emit(Op.Run, 0, RunKind.ValueOpen);
    } else if (run === "valueClose") {
      emitter.emit(Op.Run, 0, RunKind.ValueClose);
    } else if (run === "directiveClose") {
      emitter.emit(Op.Run, 0, RunKind.DirectiveClose);
    } else if (run.kind === "tag") {
      emitter.emit(Op.Run, emitter.tag(run.tag), RunKind.Tag);
    } else if (run.kind === "directive") {
      emitter.emit(Op.Run, emitter.directive(run.directive), RunKind.Directive);
    } else if (run.kind === "directiveOpen") {
      emitter.emit(Op.Run, emitter.directive(run.directive), RunKind.DirectiveOpen);
    } else {
      emitter.emit(Op.Run, emitter.string(run.text), RunKind.Raw);
    }
  }

  public override readonly toString = (): string => "";
}

export class PartsExpression extends Expression {
  constructor(content: ParsedObject[]) {
    super();
    this.AddContent(content);
  }

  override get typeName(): string {
    return "Runs";
  }

  public override PrepareIntoContainer(): void {
    for (const c of this.content) {
      c.prepare();
    }
  }

  public override EmitExpression(emitter: ProgramEmitter): void {
    if (this.content.every((c) => c instanceof Text)) {
      let text = "";
      for (const c of this.content as Text[]) {
        if (c.isCompilerNamed) {
          emitter.recordRead(c.text);
        }
        text += c.text;
      }
      emitter.emit(Op.Str, emitter.string(text), 0, STRING_RUNS);
      return;
    }
    emitter.emit(Op.BeginString);
    for (const c of this.content) {
      if (c instanceof Text && c.isCompilerNamed) {
        emitter.recordRead(c.text);
      }
      emitter.emitObject(c);
    }
    emitter.emit(Op.EndString, 0, 0, STRING_RUNS);
  }
}

export function pieceObjects(pieces: readonly PartPiece[]): ParsedObject[] {
  return pieces.flatMap((piece): ParsedObject[] => {
    if (typeof piece === "string") return piece ? [new Text(piece)] : [];
    if (piece.kind === "text") return piece.text ? [new Text(piece.text)] : [];
    return [new PartObject(piece)];
  });
}

export function staticStoryParts(expression: PartsExpression): StoryPart[] | undefined {
  const parts: StoryPart[] = [];
  for (const obj of expression.content) {
    if (obj instanceof Text) appendPart(parts, { kind: "text", text: obj.text });
    else if (
      obj instanceof PartObject &&
      typeof obj.part !== "string" &&
      obj.part.kind !== "directiveOpen"
    ) {
      appendPart(parts, obj.part);
    } else return undefined;
  }
  return parts;
}

export function valueObjects(obj: ParsedObject): ParsedObject[] {
  return [new PartObject("valueOpen"), obj, new PartObject("valueClose")];
}
