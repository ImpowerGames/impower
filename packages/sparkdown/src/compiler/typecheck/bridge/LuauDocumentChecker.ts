import type { Tree } from "@lezer/common";
import type { AstStatBlock } from "../luau/Ast";
import { LuauTypeError } from "../luau/Error";
import { accumulateErrors, parseMode, type Frontend } from "../luau/Frontend";
import type { Location, Position } from "../luau/Location";
import { TYPECHECK_MODE_NAMES, type TypecheckModeName } from "../../types/typecheckModes";
import { isLuauFile, runWrapperName } from "../../syntax/parser";
import { Mode, type HotComment, type Module, type SourceModule } from "../luau/Module";
import type { LuauDocumentCache } from "./luauDocumentCache";
import { readLuauFile, readLuauRunFile, readLuauUnits, type LuauAstUnit, type LuauAstUnits, type LuauSyntaxError } from "./readLuauAst";
import type { Scope } from "../luau/Scope";
import { readSparkdownStatements } from "./SparkdownReading";

const MODES: Record<TypecheckModeName, Mode> = {
  nonstrict: Mode.Nonstrict,
  strict: Mode.Strict,
  nocheck: Mode.NoCheck,
};

export function modeFromName(name: string): Mode | undefined {
  const known = TYPECHECK_MODE_NAMES.find((mode) => mode === name);
  return known === undefined ? undefined : MODES[known];
}

export interface LuauUnit {
  kind: "file" | "prelude" | "flow" | "definition";
  root: AstStatBlock;
  errors: LuauSyntaxError[];
  hotcomments: HotComment[];
  lines: number[];
  key: string;
  tokenRanges: Location[];
  reportedIn?: readonly Location[];
  unreadTypes?: readonly Location[];
}

export function documentPosition(unit: LuauUnit, position: Pick<Position, "line" | "column">): { line: number; character: number } {
  return { line: documentLine(unit, position.line), character: position.column };
}

export function documentLine(unit: LuauUnit, line: number): number {
  const index = Math.min(Math.max(line, 0), unit.lines.length - 1);
  return unit.lines[index] ?? 0;
}

export function utf16Column(text: string, byteColumn: number): number {
  let bytes = 0;
  let column = 0;
  while (column < text.length && bytes < byteColumn) {
    const code = text.codePointAt(column)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    column += code > 0xffff ? 2 : 1;
  }
  return column + Math.max(0, byteColumn - bytes);
}

export { isLuauFile };

function checkedUnit(read: LuauAstUnit): LuauUnit {
  if (read.kind === "block") throw new Error("A lowering block is not a document checking unit");
  return { kind: read.kind, root: read.root, errors: read.errors, hotcomments: read.hotcomments, lines: read.lines ?? [], key: read.key ?? "", tokenRanges: read.tokenRanges ?? [], ...(read.reportedIn && { reportedIn: read.reportedIn }), ...(read.unreadTypes && { unreadTypes: read.unreadTypes }) };
}

export interface SparkdownUnits {
  prelude: LuauUnit;
  flows: LuauUnit[];
  definitions: LuauUnit[];
}

const documentUnits = new WeakMap<Tree, LuauAstUnits>();

export function readDocumentUnits(
  tree: Tree,
  documentText: string,
  luauFile = false,
  cache?: LuauDocumentCache,
): LuauAstUnits {
  let read = documentUnits.get(tree);
  if (!read) {
    read = luauFile
      ? { prelude: readLuauFile(tree, documentText, { unitLines: true }, cache), flows: [], definitions: [] }
      : readLuauUnits(tree, documentText, { unitLines: true }, cache);
    for (const unit of [read.prelude, ...read.flows, ...read.definitions]) readSparkdownStatements(unit.root);
    documentUnits.set(tree, read);
  }
  return read;
}

export function sparkdownUnits(tree: Tree, documentText: string, cache?: LuauDocumentCache): SparkdownUnits {
  const read = readDocumentUnits(tree, documentText, false, cache);
  return { prelude: checkedUnit(read.prelude), flows: read.flows.map(checkedUnit), definitions: read.definitions.map(checkedUnit) };
}

export function runFileUnit(
  uri: string,
  documentText: string,
  tree: Tree,
  cache?: LuauDocumentCache,
): LuauUnit | undefined {
  if (runWrapperName(uri) === undefined) return undefined;
  const read = readLuauRunFile(tree, documentText, { unitLines: true }, cache);
  return read && checkedUnit(read);
}

export function luauFileUnit(documentText: string, tree: Tree, cache?: LuauDocumentCache): LuauUnit {
  return checkedUnit(readDocumentUnits(tree, documentText, true, cache).prelude);
}

export type CheckingUnits = { file: LuauUnit } | SparkdownUnits;

export function checkingUnits(uri: string, documentText: string, tree: Tree, cache?: LuauDocumentCache): CheckingUnits {
  const file = isLuauFile(uri) ? luauFileUnit(documentText, tree, cache) : runFileUnit(uri, documentText, tree, cache);
  return file ? { file } : sparkdownUnits(tree, documentText, cache);
}

export interface LuauUnitCheck {
  unit: LuauUnit;
  sourceModule: SourceModule;
  module: Module;
  errors: LuauTypeError[];
  mode: Mode;
}

export function checkLuauUnit(frontend: Frontend, name: string, unit: LuauUnit, defaultMode: Mode, environmentScope?: Scope): LuauUnitCheck {
  readSparkdownStatements(unit.root);
  const hotcomments = unit.kind === "file" ? unit.hotcomments : [];
  const sourceModule: SourceModule = {
    name,
    humanReadableName: name,
    root: unit.root,
    mode: parseMode(hotcomments),
    hotcomments,
    parseErrors: unit.errors.map((e) => new LuauTypeError(e.location, { kind: "SyntaxError", message: e.message }, name)),
  };
  const result = frontend.checkSourceModule(sourceModule, defaultMode, environmentScope);
  const mode = sourceModule.mode ?? defaultMode;
  const errors = accumulateErrors([...sourceModule.parseErrors, ...result.module.errors]);
  return { unit, sourceModule, module: result.module, errors, mode };
}
