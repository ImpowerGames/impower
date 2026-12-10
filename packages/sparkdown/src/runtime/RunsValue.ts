import {
  appendRun,
  plainText,
  type CarriedDirective,
  type CompiledTag,
  type DisplayRun,
} from "../display/displayRuns";
import { InkObject } from "./Object";
import { ObjectValue, StringValue, Value, ValueType } from "./Value";

export class RunsValue extends Value<readonly DisplayRun[]> {
  constructor(runs: readonly DisplayRun[]) {
    super(runs);
  }

  get runs(): readonly DisplayRun[] {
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
    if (newType === ValueType.String) return new StringValue(plainText(this.runs));
    throw this.BadCastException(newType);
  }

  public override toString(): string {
    return plainText(this.runs);
  }

  public override Copy(): InkObject {
    return this;
  }
}

export type RunMarkData =
  | { readonly kind: "tag"; readonly tag: CompiledTag }
  | { readonly kind: "directive"; readonly directive: CarriedDirective }
  | { readonly kind: "raw"; readonly text: string }
  | { readonly kind: "valueOpen" }
  | { readonly kind: "valueClose" };

export class RunMark extends InkObject {
  constructor(public readonly mark: RunMarkData) {
    super();
  }

  public override Copy(): InkObject {
    return this;
  }
}

export const VALUE_OPEN = new RunMark({ kind: "valueOpen" });
export const VALUE_CLOSE = new RunMark({ kind: "valueClose" });

export class RunsBuilder {
  protected readonly _runs: DisplayRun[] = [];
  protected _values = 0;
  protected _value = "";

  get runs(): DisplayRun[] {
    this.closeValue();
    return this._runs;
  }

  add(obj: InkObject | null | undefined): void {
    if (obj instanceof StringValue) {
      this.text(obj.value ?? "");
    } else if (obj instanceof RunsValue) {
      this.addAll(obj.runs);
    } else if (obj instanceof RunMark) {
      this.mark(obj.mark);
    } else if (obj instanceof ObjectValue) {
      this.addAll(tableRuns(obj));
    }
  }

  addAll(runs: readonly DisplayRun[]): void {
    this.closeValue();
    for (const run of runs) appendRun(this._runs, run);
  }

  text(text: string): void {
    if (this._values > 0) this._value += text;
    else appendRun(this._runs, { kind: "text", text });
  }

  mark(mark: RunMarkData): void {
    if (mark.kind === "valueOpen") {
      this._values += 1;
    } else if (mark.kind === "valueClose") {
      if (this._values > 0 && --this._values === 0) this.closeValue();
    } else {
      this.closeValue();
      appendRun(this._runs, mark);
    }
  }

  protected closeValue(): void {
    if (this._value) appendRun(this._runs, { kind: "value", text: this._value });
    this._value = "";
  }
}

export function tableRuns(table: ObjectValue): readonly DisplayRun[] {
  const text = table.value?.get("text");
  if (text instanceof RunsValue) return text.runs;
  if (text instanceof StringValue && text.value) return [{ kind: "value", text: text.value }];
  return [];
}

export function runsOf(objects: readonly InkObject[]): DisplayRun[] {
  const builder = new RunsBuilder();
  for (const obj of objects) builder.add(obj);
  return builder.runs;
}
