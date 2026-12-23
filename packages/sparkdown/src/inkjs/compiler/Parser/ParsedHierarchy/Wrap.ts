import { ParsedObject } from "./Object";
import type { ProgramEmitter } from "../../../../program/ProgramEmitter";
import { Op } from "../../../../program/ProgramInstructions";

export type WrappedMarker =
  | { readonly kind: "beginScope" }
  | { readonly kind: "endScope" }
  | { readonly kind: "tag"; readonly text: string };

export class Wrap extends ParsedObject {
  constructor(readonly marker: WrappedMarker) {
    super();
  }

  protected override Prepare(): boolean {
    return true;
  }

  public override EmitProgram(emitter: ProgramEmitter): void {
    switch (this.marker.kind) {
      case "beginScope":
        emitter.emit(Op.BeginScope);
        return;
      case "endScope":
        emitter.emit(Op.EndScope);
        return;
      case "tag":
        emitter.emit(Op.Tag, emitter.string(this.marker.text));
        return;
    }
  }
}
