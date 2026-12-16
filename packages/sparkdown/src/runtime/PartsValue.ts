import {
  appendPart,
  plainText,
  type CompiledDirective,
  type CompiledTag,
  type StoryPart,
} from "../display/storyParts";
import { InkObject } from "./Object";
import { ObjectValue, StringValue, Value, ValueType } from "./Value";

export class PartsValue extends Value<readonly StoryPart[]> {
  constructor(runs: readonly StoryPart[]) {
    super(runs);
  }

  get parts(): readonly StoryPart[] {
    return this.value ?? [];
  }

  public get valueType(): ValueType {
    return ValueType.Runs;
  }

  public get isTruthy(): boolean {
    return true;
  }

  public Cast(newType: ValueType): Value<any> {
    if (newType === this.valueType) return this;
    if (newType === ValueType.String) return new StringValue(plainText(this.parts));
    throw this.BadCastException(newType);
  }

  public override toString(): string {
    return plainText(this.parts);
  }

  public override Copy(): InkObject {
    return this;
  }
}

export type PartMarkData =
  | { readonly kind: "tag"; readonly tag: CompiledTag }
  | { readonly kind: "directive"; readonly directive: CompiledDirective }
  | { readonly kind: "raw"; readonly text: string }
  | { readonly kind: "valueOpen" }
  | { readonly kind: "valueClose" };

export class PartMark extends InkObject {
  constructor(public readonly mark: PartMarkData) {
    super();
  }

  public override Copy(): InkObject {
    return this;
  }
}

export const VALUE_OPEN = new PartMark({ kind: "valueOpen" });
export const VALUE_CLOSE = new PartMark({ kind: "valueClose" });

export class PartsBuilder {
  protected readonly _parts: StoryPart[] = [];
  protected _values = 0;
  protected _value = "";

  get parts(): StoryPart[] {
    this.closeValue();
    return this._parts;
  }

  add(obj: InkObject | null | undefined): void {
    if (obj instanceof StringValue) {
      this.text(obj.value ?? "");
    } else if (obj instanceof PartsValue) {
      this.addAll(obj.parts);
    } else if (obj instanceof PartMark) {
      this.mark(obj.mark);
    } else if (obj instanceof ObjectValue) {
      this.addAll(tableParts(obj));
    }
  }

  addAll(runs: readonly StoryPart[]): void {
    this.closeValue();
    for (const run of runs) appendPart(this._parts, run);
  }

  text(text: string): void {
    if (this._values > 0) this._value += text;
    else appendPart(this._parts, { kind: "text", text });
  }

  mark(mark: PartMarkData): void {
    if (mark.kind === "valueOpen") {
      this._values += 1;
    } else if (mark.kind === "valueClose") {
      if (this._values > 0 && --this._values === 0) this.closeValue();
    } else {
      this.closeValue();
      appendPart(this._parts, mark);
    }
  }

  protected closeValue(): void {
    if (this._value) appendPart(this._parts, { kind: "value", text: this._value });
    this._value = "";
  }
}

export function tableParts(table: ObjectValue): readonly StoryPart[] {
  const text = table.value?.get("text");
  if (text instanceof PartsValue) return text.parts;
  if (text instanceof StringValue && text.value) return [{ kind: "value", text: text.value }];
  return [];
}

export function partsOf(objects: readonly InkObject[]): StoryPart[] {
  const builder = new PartsBuilder();
  for (const obj of objects) builder.add(obj);
  return builder.parts;
}
