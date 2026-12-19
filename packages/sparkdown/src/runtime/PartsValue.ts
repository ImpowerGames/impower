import {
  appendPart,
  shownText,
  valuePart,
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
    if (newType === ValueType.String) return new StringValue(shownText(this.parts));
    throw this.BadCastException(newType);
  }

  public override toString(): string {
    return shownText(this.parts);
  }

  public override Copy(): InkObject {
    return this;
  }
}

export type PartMarkData =
  | { readonly kind: "tag"; readonly tag: CompiledTag }
  | { readonly kind: "directive"; readonly directive: CompiledDirective }
  | { readonly kind: "directiveOpen"; readonly directive: CompiledDirective }
  | { readonly kind: "directiveClose" }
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
export const DIRECTIVE_CLOSE = new PartMark({ kind: "directiveClose" });

export class PartsBuilder {
  protected readonly _parts: StoryPart[] = [];
  protected readonly _openDirectives: { directive: CompiledDirective; inner: PartsBuilder }[] = [];
  protected _values = 0;
  protected _value = "";

  get parts(): StoryPart[] {
    while (this._openDirectives.length > 0) this.closeDirective();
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
    const active = this._openDirectives.at(-1);
    if (active) {
      active.inner.addAll(runs);
      return;
    }
    this.closeValue();
    for (const run of runs) appendPart(this._parts, run);
  }

  text(text: string): void {
    const active = this._openDirectives.at(-1);
    if (active) {
      active.inner.text(text);
      return;
    }
    if (this._values > 0) this._value += text;
    else appendPart(this._parts, { kind: "text", text });
  }

  mark(mark: PartMarkData): void {
    if (mark.kind === "directiveOpen") {
      const active = this._openDirectives.at(-1);
      if (!active) this.closeValue();
      this._openDirectives.push({ directive: mark.directive, inner: new PartsBuilder() });
      return;
    }
    if (mark.kind === "directiveClose") {
      this.closeDirective();
      return;
    }
    const active = this._openDirectives.at(-1);
    if (active) {
      active.inner.mark(mark);
      return;
    }
    if (mark.kind === "valueOpen") {
      this._values += 1;
    } else if (mark.kind === "valueClose") {
      if (this._values > 0 && --this._values === 0) this.closeValue();
    } else {
      this.closeValue();
      appendPart(this._parts, mark);
    }
  }

  protected closeDirective(): void {
    const frame = this._openDirectives.pop();
    if (!frame) return;
    const part: StoryPart = {
      kind: "directive",
      directive: { ...frame.directive, text: frame.inner.parts },
    };
    const parent = this._openDirectives.at(-1);
    if (parent) parent.inner.addAll([part]);
    else appendPart(this._parts, part);
  }

  protected closeValue(): void {
    if (this._value) appendPart(this._parts, valuePart(this._value));
    this._value = "";
  }
}

export function tableParts(table: ObjectValue): readonly StoryPart[] {
  const text = table.value?.get("text");
  if (text instanceof PartsValue) return text.parts;
  if (text instanceof StringValue && text.value) return [valuePart(text.value)];
  return [];
}

export function partsOf(objects: readonly InkObject[]): StoryPart[] {
  const builder = new PartsBuilder();
  for (const obj of objects) builder.add(obj);
  return builder.parts;
}
