import { Expression } from "./Expression";
import { ObjectExpression, ObjectExpressionEntry } from "./ObjectExpression";
import { StringExpression } from "./StringExpression";
import type { ParsedObject } from "../Object";
import { Text } from "../Text";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";

export class PictureExpression extends Expression {
  private readonly _table: ObjectExpression;

  constructor(public readonly look: string) {
    super();
    const { $type, $name } = this.definitionName;
    this._table = new ObjectExpression([
      new ObjectExpressionEntry("$type", new StringExpression([new Text($type)])),
      new ObjectExpressionEntry("$name", new StringExpression([new Text($name)])),
    ]);
    this.AddContent(this._table);
  }

  get definitionName(): { $type: string; $name: string } {
    return { $type: "filteredimage", $name: this.look };
  }

  override get canFail(): boolean {
    return false;
  }

  override get typeName(): string {
    return "Picture";
  }

  public override PrepareIntoContainer(): void {
    this._table.PrepareIntoContainer();
  }

  public override EmitExpression(emitter: ProgramEmitter): void {
    emitter.emitObject(this._table);
  }

  public override readonly toString = (): string => `image.${this.look}`;

  public override Equals(obj: ParsedObject): boolean {
    return obj instanceof PictureExpression && obj.look === this.look;
  }
}
