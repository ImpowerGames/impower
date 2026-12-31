import type { Tree } from "@lezer/common";
import type { StoryStatements } from "../../../analysis-backend/contract";
import type { AstStatBlock } from "../luau/Ast";
import type { Location, Position } from "../luau/Location";
import type { PlainText, Reported } from "../../types/diagnosticTypes";
import { TYPECHECK_MODE_NAMES, type TypecheckModeName } from "../../types/typecheckModes";
import { isLuauFile, runWrapperName } from "../../syntax/parser";
import { Mode, type HotComment } from "../luau/Module";
import type { LuauDocumentCache } from "./luauDocumentCache";
import { declareAnnotations } from "./annotationTypes";
import type { TreeNodeRef } from "./luauReadTypes";
import { readLuauFile, readLuauRunFile, readLuauUnits, type LuauAstUnit, type LuauAstUnits, type LuauSyntaxError, type ReadOptions } from "./readLuauAst";
import { readSparkdownStatements } from "./SparkdownReading";
import { declareStores } from "./storeDeclarations";

const MODES: Record<TypecheckModeName, Mode> = {
  nonstrict: Mode.Nonstrict,
  strict: Mode.Strict,
  nocheck: Mode.NoCheck,
};

export function modeFromName(name: string): Mode | undefined {
  const known = TYPECHECK_MODE_NAMES.find((mode) => mode === name);
  return known === undefined ? undefined : MODES[known];
}

export interface TableGiven {
  table: Location;
  values: readonly Location[];
}

export interface LuauUnit {
  kind: "file" | "prelude" | "flow" | "definition" | "definitionFunction" | "definitionRead" | "definitionValue";
  root: AstStatBlock;
  errors: LuauSyntaxError[];
  hotcomments: HotComment[];
  lines: number[];
  firstLine?: number;
  header?: TreeNodeRef;
  key: string;
  tokenRanges: Location[];
  markRanges: Location[];
  reportedIn?: readonly Location[];
  unreadTypes?: readonly Location[];
  messages?: ReadonlyMap<string, Reported | PlainText>;
  functionBodies?: readonly Location[];
  tablesGiven?: readonly TableGiven[];
  failureSubject?: string;
  withArms?: LuauUnit;
  story?: UnitStory;
  forLists?: boolean;
}

export interface UnitStory {
  statements: StoryStatements;
  returns: readonly Position[];
  lines: number[];
  unfinished: ReadonlySet<number>;
  forLists: boolean;
  key: string;
}

export interface DefinitionReads {
  units: readonly LuauUnit[];
  story: ReadonlyMap<AstStatBlock, UnitStory>;
}

export const STORY_LINES = 1 << 24;
export const HIDDEN_LINES = 1 << 26;

export const isHiddenLine = (line: number): boolean => line >= HIDDEN_LINES / 2;

export const isStoryLine = (line: number): boolean => line >= STORY_LINES;

export function documentPosition(unit: LuauUnit, position: Pick<Position, "line" | "column">): { line: number; character: number } {
  return { line: documentLine(unit, position.line), character: position.column };
}

export function documentLine(unit: LuauUnit, line: number): number {
  if (isStoryLine(line)) return unit.story?.lines[line - STORY_LINES] ?? 0;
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
  return { kind: read.kind, root: read.root, errors: read.errors, hotcomments: read.hotcomments, lines: read.lines ?? [], key: read.key ?? "", tokenRanges: read.tokenRanges ?? [], markRanges: read.markRanges ?? [], ...(read.header && { header: read.header }), ...(read.reportedIn && { reportedIn: read.reportedIn }), ...(read.unreadTypes && { unreadTypes: read.unreadTypes }), ...(read.withArms && { withArms: checkedUnit(read.withArms) }) };
}

export interface SparkdownUnits {
  prelude: LuauUnit;
  flows: LuauUnit[];
  emptyFlows: LuauUnit[];
  definitions: LuauUnit[];
  definitionFunctions: LuauUnit[];
}

const documentUnits = new WeakMap<Tree, LuauAstUnits>();

const LINTED_UNITS: ReadOptions = { unitLines: true, arms: "besideInFunctions" };

export function readDocumentUnits(
  tree: Tree,
  documentText: string,
  luauFile = false,
  cache?: LuauDocumentCache,
): LuauAstUnits {
  let read = documentUnits.get(tree);
  if (!read) {
    read = luauFile
      ? { prelude: readLuauFile(tree, documentText, LINTED_UNITS, cache), flows: [], emptyFlows: [], definitions: [], definitionFunctions: [], flowRanges: [] }
      : readLuauUnits(tree, documentText, LINTED_UNITS, cache);
    for (const unit of [read.prelude, ...read.flows, ...read.emptyFlows, ...read.definitions, ...read.definitionFunctions].flatMap((unit) => [unit, ...(unit.withArms ? [unit.withArms] : [])])) readSparkdownStatements(unit.root);
    documentUnits.set(tree, read);
  }
  return read;
}

const storeUnits = new WeakMap<LuauAstUnits, SparkdownUnits>();

export function sparkdownUnits(tree: Tree, documentText: string, cache?: LuauDocumentCache): SparkdownUnits {
  const read = readDocumentUnits(tree, documentText, false, cache);
  let units = storeUnits.get(read);
  if (!units) {
    const written = checkedUnit(read.prelude);
    const { root, texts } = declareAnnotations(declareStores(read.prelude.root), tree, documentText, cache);
    units = {
      prelude: { ...written, root, key: [written.key, ...texts].join("\u0000") },
      flows: read.flows.map(checkedUnit),
      emptyFlows: read.emptyFlows.map(checkedUnit),
      definitions: read.definitions.map(checkedUnit),
      definitionFunctions: read.definitionFunctions.map(checkedUnit),
    };
    storeUnits.set(read, units);
  }
  return units;
}

const runUnits = new WeakMap<Tree, LuauUnit>();

export function runFileUnit(
  uri: string,
  documentText: string,
  tree: Tree,
  cache?: LuauDocumentCache,
): LuauUnit | undefined {
  if (runWrapperName(uri) === undefined) return undefined;
  const known = runUnits.get(tree);
  if (known) return known;
  const read = readLuauRunFile(tree, documentText, { unitLines: true }, cache);
  const unit = read && checkedUnit(read);
  if (unit) runUnits.set(tree, unit);
  return unit;
}

export function luauFileUnit(documentText: string, tree: Tree, cache?: LuauDocumentCache): LuauUnit {
  return checkedUnit(readDocumentUnits(tree, documentText, true, cache).prelude);
}

export type CheckingUnits = { file: LuauUnit } | SparkdownUnits;

export function checkingUnits(uri: string, documentText: string, tree: Tree, cache?: LuauDocumentCache): CheckingUnits {
  const file = isLuauFile(uri) ? luauFileUnit(documentText, tree, cache) : runFileUnit(uri, documentText, tree, cache);
  return file ? { file } : sparkdownUnits(tree, documentText, cache);
}
