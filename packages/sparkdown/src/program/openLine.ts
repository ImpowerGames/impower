import { PartObject, PartsExpression } from "../compiler/lower/display/partObjects";
import { ConditionalSingleBranch } from "../inkjs/compiler/Parser/ParsedHierarchy/Conditional/ConditionalSingleBranch";
import { Conditional } from "../inkjs/compiler/Parser/ParsedHierarchy/Conditional/Conditional";
import { ContentList } from "../inkjs/compiler/Parser/ParsedHierarchy/ContentList";
import {
  ObjectExpression,
  type ObjectExpressionEntry,
} from "../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { FunctionCall } from "../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import type { ParsedObject } from "../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Sequence } from "../inkjs/compiler/Parser/ParsedHierarchy/Sequence/Sequence";
import { Weave } from "../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import { OPEN_DISPLAY_KEYS } from "./displayCallFlags";
import type { ProgramEmitter } from "./ProgramEmitter";
import { CALL_DISCARD, CALL_OPEN, ConstValue, Op, RunKind, STRING_RUNS } from "./ProgramInstructions";

const LINE_END_KEYS: ReadonlySet<unknown> = new Set([...OPEN_DISPLAY_KEYS, "pause", "onward", "extend"]);

export interface OpenLine {
  readonly entriesBeforeText: readonly ObjectExpressionEntry[];
  readonly entriesAfterText: readonly ObjectExpressionEntry[];
  readonly openMarks: readonly PartObject[];
}

const holdsOptions = (obj: ParsedObject): boolean =>
  obj instanceof ContentList ||
  obj instanceof Weave ||
  obj instanceof Sequence ||
  obj instanceof Conditional ||
  obj instanceof ConditionalSingleBranch;

function marksOpenBefore(child: ParsedObject, parent: ParsedObject): PartObject[] {
  const open: PartObject[] = [];
  for (const sibling of parent.content) {
    if (sibling === child) break;
    if (!(sibling instanceof PartObject)) continue;
    const { part } = sibling;
    if (part === "valueOpen" || (typeof part !== "string" && part.kind === "directiveOpen")) open.push(sibling);
    else if (part === "valueClose" || part === "directiveClose") open.pop();
  }
  return open;
}

export function openLineOf(divert: ParsedObject): OpenLine | null {
  const openMarks: PartObject[] = [];
  let child = divert;
  let parent = divert.parent;
  while (parent && holdsOptions(parent)) {
    openMarks.unshift(...marksOpenBefore(child, parent));
    child = parent;
    parent = parent.parent;
  }
  if (!(parent instanceof PartsExpression)) return null;
  openMarks.unshift(...marksOpenBefore(child, parent));
  const table = parent.parent;
  const call = table?.parent?.parent;
  if (!(table instanceof ObjectExpression) || !(call instanceof FunctionCall)) return null;
  if (call.name !== "display" || call.args[0] !== table) return null;
  const at = table.entries.findIndex(({ key, value }) => key === "text" && value === parent);
  if (at < 0) return null;
  return {
    entriesBeforeText: table.entries.slice(0, at),
    entriesAfterText: table.entries.slice(at + 1),
    openMarks,
  };
}

function emitEntries(entries: readonly ObjectExpressionEntry[], emitter: ProgramEmitter): void {
  for (const { key, value } of entries) {
    emitter.emit(Op.Str, emitter.string(String(key)));
    emitter.emitObject(value);
  }
}

export function showOpenLine(
  { entriesBeforeText, entriesAfterText, openMarks }: OpenLine,
  emitter: ProgramEmitter,
): void {
  for (const { part } of [...openMarks].reverse()) {
    emitter.emit(Op.Run, 0, part === "valueOpen" ? RunKind.ValueClose : RunKind.DirectiveClose);
  }
  emitter.emit(Op.EndString, 0, 0, STRING_RUNS);
  const kept = entriesAfterText.filter(({ key }) => !LINE_END_KEYS.has(key));
  emitEntries(kept, emitter);
  emitter.emit(Op.Str, emitter.string("open"));
  emitter.emit(Op.Const, 0, ConstValue.True);
  emitter.emit(Op.MakeTable, entriesBeforeText.length + kept.length + 2);
  emitter.emit(Op.CallStd, emitter.string("display"), 1, CALL_DISCARD | CALL_OPEN);
}

export function resumeLineText({ entriesBeforeText, openMarks }: OpenLine, emitter: ProgramEmitter): void {
  emitEntries(entriesBeforeText, emitter);
  emitter.emit(Op.Str, emitter.string("text"));
  emitter.emit(Op.BeginString);
  for (const mark of openMarks) emitter.emitObject(mark);
}
