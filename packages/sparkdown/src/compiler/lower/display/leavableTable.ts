import { Conditional } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/Conditional";
import { ConditionalSingleBranch } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/ConditionalSingleBranch";
import { ContentList } from "../../../inkjs/compiler/Parser/ParsedHierarchy/ContentList";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import {
  ObjectExpression,
  type ObjectExpressionEntry,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import type { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Sequence } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Sequence/Sequence";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { TunnelOnwards } from "../../../inkjs/compiler/Parser/ParsedHierarchy/TunnelOnwards";
import { Weave } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import { OPEN_DISPLAY_KEYS } from "../../../program/displayCallFlags";
import type { ProgramEmitter, ProgramLabel } from "../../../program/ProgramEmitter";
import {
  CALL_DISCARD,
  CALL_OPEN,
  ConstValue,
  Op,
  RunKind,
  SET_DECLARE,
  STRING_RUNS,
} from "../../../program/ProgramInstructions";
import { loopExitOf } from "../memo/statementShape";
import { PartObject } from "./partObjects";

const LINE_END_KEYS: ReadonlySet<unknown> = new Set([...OPEN_DISPLAY_KEYS, "pause", "onward", "extend"]);
const LINE_BEGINNING_KEYS: ReadonlySet<unknown> = new Set(["tags", "continues"]);
const ENDS_THE_CALL_MAKES: ReadonlySet<unknown> = new Set(["glue", "extend", "onward", "caption"]);

export const leavesLine = (obj: ParsedObject): boolean =>
  obj instanceof TunnelOnwards || (obj instanceof Divert && !loopExitOf.has(obj));

export const returnsToLine = (obj: ParsedObject | undefined): boolean =>
  obj instanceof Divert && (obj.isTunnel || obj.isThread);

const holdsObjectsInOrder = (obj: ParsedObject): boolean => obj instanceof ContentList || obj instanceof Weave;

const holdsOptions = (obj: ParsedObject): boolean =>
  holdsObjectsInOrder(obj) ||
  obj instanceof Sequence ||
  obj instanceof Conditional ||
  obj instanceof ConditionalSingleBranch;

export type OptionDiverts = "none" | "leave" | "return";

export function optionDivertsIn(objects: readonly ParsedObject[]): OptionDiverts {
  let found: OptionDiverts = "none";
  for (let i = 0; i < objects.length; i += 1) {
    const obj = objects[i]!;
    const inner = holdsOptions(obj) ? optionDivertsIn(obj.content) : "none";
    const next = objects[i + 1];
    const ends = leavesLine(obj) && !(next && leavesLine(next));
    if (inner === "return" || (ends && returnsToLine(obj))) return "return";
    if (inner === "leave" || ends) found = "leave";
  }
  return found;
}

export interface ResumedLine {
  readonly routing?: readonly ObjectExpressionEntry[];
  readonly flags: readonly string[];
}

const opensMark = ({ part }: PartObject): boolean =>
  part === "valueOpen" || (typeof part !== "string" && part.kind === "directiveOpen");

const closesMark = ({ part }: PartObject): boolean => part === "valueClose" || part === "directiveClose";

const showsNothing = (obj: ParsedObject): boolean =>
  (obj instanceof PartObject && closesMark(obj)) || (obj instanceof Text && obj.text.trim().length === 0);

interface PlaceInLine {
  readonly table: LeavableTable;
  readonly openMarks: readonly PartObject[];
  readonly isLast: boolean;
}

function placeInLine(divert: ParsedObject, lastOfRun: ParsedObject): PlaceInLine | null {
  const openMarks: PartObject[] = [];
  let isLast = true;
  let first = divert;
  let last = lastOfRun;
  for (let parent = divert.parent; parent; parent = parent.parent) {
    const isText = parent.parent instanceof LeavableTable;
    if (isText || holdsObjectsInOrder(parent)) {
      const before = parent.content.slice(0, parent.content.findIndex((obj) => obj === first));
      const open: PartObject[] = [];
      for (const obj of before) {
        if (!(obj instanceof PartObject)) continue;
        if (opensMark(obj)) open.push(obj);
        else if (closesMark(obj)) open.pop();
      }
      openMarks.unshift(...open);
      isLast &&= parent.content.slice(parent.content.findIndex((obj) => obj === last) + 1).every(showsNothing);
    }
    if (isText) {
      const table = parent.parent as LeavableTable;
      return table.textValue === parent ? { table, openMarks, isLast } : null;
    }
    if (!holdsOptions(parent)) return null;
    first = last = parent;
  }
  return null;
}

export class LeavableTable extends ObjectExpression {
  private _returned = -1;
  private _end: ProgramLabel = { offset: -1 };
  private _scopes = 0;

  constructor(
    entries: ObjectExpressionEntry[],
    private readonly _resumed: ResumedLine | null,
  ) {
    super(entries);
    for (const { value } of _resumed?.routing ?? []) this.AddContent(value);
  }

  get textValue(): ParsedObject | undefined {
    return this.entries[this.textAt]?.value;
  }

  private get textAt(): number {
    return this.entries.findIndex(({ key }) => key === "text");
  }

  public override PrepareIntoContainer(): void {
    super.PrepareIntoContainer();
    for (const { value } of this._resumed?.routing ?? []) value.PrepareIntoContainer();
  }

  public override EmitExpression(emitter: ProgramEmitter): void {
    this._end = { offset: -1 };
    this._scopes = emitter.openScopes;
    if (this._resumed) {
      this._returned = emitter.temporary();
      emitter.emit(Op.Const, 0, ConstValue.False);
      emitter.emit(Op.SetVar, this._returned, 0, SET_DECLARE);
    }
    this.emitBeginning(emitter, false);
    emitter.emitObject(this.textValue!);
    this.emitEnding(emitter, false);
  }

  public emitAfterCall(emitter: ProgramEmitter): void {
    emitter.bind(this._end);
  }

  public emitDiverts(
    emitter: ProgramEmitter,
    { openMarks, isLast }: Omit<PlaceInLine, "table">,
    returns: boolean,
    emitRun: () => void,
  ): void {
    for (const { part } of [...openMarks].reverse()) {
      emitter.emit(Op.Run, 0, part === "valueOpen" ? RunKind.ValueClose : RunKind.DirectiveClose);
    }
    emitter.emit(Op.EndString, 0, 0, STRING_RUNS);
    this.emitEnding(emitter, true);
    emitter.emit(Op.CallStd, emitter.string("display"), 1, CALL_DISCARD | CALL_OPEN);
    emitRun();
    if (returns && isLast && !this.entries.some(({ key }) => ENDS_THE_CALL_MAKES.has(key))) {
      if (!this.entries.some(({ key }) => key === "open")) emitter.emit(Op.Newline);
      emitter.jumpOutOfScopes(this._end, this._scopes);
    } else if (returns) {
      emitter.emit(Op.Const, 0, ConstValue.True);
      emitter.emit(Op.SetVar, this._returned);
    }
    this.emitBeginning(emitter, returns);
    emitter.emit(Op.BeginString);
    for (const mark of openMarks) emitter.emitObject(mark);
  }

  private emitBeginning(emitter: ProgramEmitter, resumed: boolean): void {
    for (const { key, value } of this._resumed?.routing ?? []) {
      this.emitKey(emitter, key);
      if (resumed) emitter.emitObject(value);
      else emitter.emit(Op.Const, 0, ConstValue.Nil);
    }
    for (const { key, value } of this.entries.slice(0, this.textAt)) {
      this.emitKey(emitter, key);
      emitter.emitObject(value);
    }
    this.emitKey(emitter, "text");
  }

  private emitEnding(emitter: ProgramEmitter, staysOpen: boolean): void {
    const entries = this.entries.slice(this.textAt + 1).filter(({ key }) => !staysOpen || !LINE_END_KEYS.has(key));
    const nil = () => emitter.emit(Op.Const, 0, ConstValue.Nil);
    for (const { key, value } of entries) {
      this.emitKey(emitter, key);
      if (this._resumed && LINE_BEGINNING_KEYS.has(key)) {
        this.emitByReturn(emitter, nil, () => emitter.emitObject(value));
      } else {
        emitter.emitObject(value);
      }
    }
    const flags = this._resumed?.flags ?? [];
    for (const flag of flags) {
      this.emitKey(emitter, flag);
      this.emitByReturn(emitter, () => emitter.emit(Op.Const, 0, ConstValue.True), nil);
    }
    if (staysOpen) {
      this.emitKey(emitter, "open");
      emitter.emit(Op.Const, 0, ConstValue.True);
    }
    const routed = this._resumed?.routing?.length ?? 0;
    emitter.emit(Op.MakeTable, routed + this.textAt + 1 + entries.length + flags.length + (staysOpen ? 1 : 0));
  }

  private emitByReturn(emitter: ProgramEmitter, returned: () => void, beginning: () => void): void {
    emitter.emit(Op.GetVar, this._returned);
    const before = emitter.jump(Op.JumpIfFalse);
    returned();
    const end = emitter.jump(Op.Jump);
    emitter.bind(before);
    beginning();
    emitter.bind(end);
  }

  private emitKey(emitter: ProgramEmitter, key: ObjectExpressionEntry["key"]): void {
    emitter.emit(Op.Str, emitter.string(String(key)));
  }
}

export function emitLeavingLine(
  emitter: ProgramEmitter,
  run: readonly ParsedObject[],
  emitRun: () => void,
): boolean {
  const last = run[run.length - 1]!;
  const place = placeInLine(run[0]!, last);
  if (!place) return false;
  place.table.emitDiverts(emitter, place, returnsToLine(last), emitRun);
  return true;
}
