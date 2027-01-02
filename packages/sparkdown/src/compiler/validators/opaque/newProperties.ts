import { parseSpeculatively } from "@impower/textmate-grammar-tree/src/tree/utils/parseSpeculatively";
import type { SyntaxNode, Tree } from "@lezer/common";
import { BUILTINS_PRELUDE_URI } from "../../builtins/preludeTypes";
import { isSceneOf, readDefinitionReads } from "../../lint/definitionReads";
import { scriptLints } from "../../lint/scriptLints";
import { constantNumber } from "../../lower/define/configDefineEval";
import { defineReader } from "../../lower/define/defineReader";
import { unreadDefineLines } from "../../lower/define/unreadDefineLines";
import { isBlankOrComment } from "../../syntax/codeComments";
import { sharedSparkdownParser } from "../../syntax/parser";
import { RESERVED } from "../../syntax/ruleNames";
import { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import { luauOffsetPosition, luauPositionOffset, readLuauExpression, readLuauTrivia } from "../../typecheck/bridge/readLuauAst";
import { stringText } from "../../typecheck/bridge/readLuauWrites";
import { AstExprConstantString, AstExprGlobal, AstExprGroup, AstExprSparkdownNew, AstExprTable, TableItemKind, type AstExpr, type AstExprTableItem } from "../../typecheck/luau/Ast";
import type { Location } from "../../typecheck/luau/Location";
import type { SparkProgram } from "../../types/programTypes";
import type { LiveInputs } from "../programView";
import { ITEM } from "../tables/definitionProperties";
import type { DefinedTarget } from "./definitionReadings";
import { initsWrittenIn, kindGivenProperties } from "./givenProperties";
import { programDefinitions } from "./undeclaredProperties";

export interface WrittenProperty {
  path: string[];
  text?: string;
}

export interface NewPropertyPlace {
  newFrom: number;
  definition: AstExpr;
  path: string[];
  siblings: string[];
  written: WrittenProperty[];
  from: number;
  to: number;
}

export interface NewPropertyKey extends NewPropertyPlace {
  key: string;
}

export interface NewPropertyValue extends NewPropertyKey {
  isItem: boolean;
}

export interface ProgramScript {
  uri: string;
  tree: Tree;
  read(from: number, to: number): string;
  cache?: LuauDocumentCache;
}

interface TableEntry {
  path: string[];
  item: AstExprTableItem;
  table: AstExprTable;
}

const PLACED = "placed_property_at_cursor";

const PLACED_VALUE = "placed_value_at_cursor";

const ENDS_PROPERTY = new Set([",", ";", "}"]);

const TYPED_NAME = /[\p{L}\p{N}_@]*$/u;

const REST_OF_NAME = /^[\p{L}\p{N}_@]*/u;

const STARTS_WITH_DIGIT = /^\p{N}/u;

const STARTS_NAME = /^[\p{L}_]/u;

const NAME_LENGTH_READ = 256;

const FIRST_LENGTH_READ = 256;

const isTrivia = ({ name }: SyntaxNode): boolean => name === "ExtraWhitespace" || name === "Newline" || name.endsWith("Comment");

const lastWritten = (last: SyntaxNode | null): SyntaxNode | null =>
  last && (last.from === last.to || isTrivia(last)) ? lastWritten(last.prevSibling) : last;

function newGivenThis(node: SyntaxNode): SyntaxNode | null {
  let before = lastWritten(node.prevSibling);
  while (before && before.name !== "LuauNewExpression") before = lastWritten(before.lastChild);
  return before;
}

const withoutGroups = (expr: AstExpr | undefined): AstExpr | undefined => (expr instanceof AstExprGroup ? withoutGroups(expr.expr) : expr);

interface GivenTable {
  newFrom: number;
  definition: AstExpr;
  table: AstExprTable;
}

function givenTableAround(tree: Tree, offset: number, text: string): GivenTable | null {
  for (let node: SyntaxNode | null = tree.resolveInner(offset, 1); node; node = node.parent) {
    const made = newGivenThis(node);
    if (!made) continue;
    const { expr } = readLuauExpression([made, node], text);
    if (!(expr instanceof AstExprSparkdownNew) || !expr.definition) return null;
    const table = withoutGroups(expr.args[0]);
    return table instanceof AstExprTable ? { newFrom: made.from, definition: expr.definition, table } : null;
  }
  return null;
}

const nameOf = ({ key }: AstExprTableItem): string | undefined => (key instanceof AstExprConstantString ? stringText(key) : undefined);

function segmentOf(item: AstExprTableItem): string | undefined {
  if (item.kind === TableItemKind.List) return ITEM;
  return nameOf(item) ?? (item.key && constantNumber(item.key) !== null ? ITEM : undefined);
}

function entryIn(table: AstExprTable, isWanted: (item: AstExprTableItem) => boolean, path: string[] = []): TableEntry | null {
  for (const item of table.items) {
    if (isWanted(item)) return { path, item, table };
    const inner = withoutGroups(item.value);
    const segment = segmentOf(item);
    const found = inner instanceof AstExprTable && segment !== undefined ? entryIn(inner, isWanted, [...path, segment]) : null;
    if (found) return found;
  }
  return null;
}

const writtenIn = (table: AstExprTable, path: string[] = []): WrittenProperty[] =>
  table.items.flatMap((item) => {
    const segment = segmentOf(item);
    if (segment === undefined) return [];
    const at = [...path, segment];
    const value = withoutGroups(item.value);
    const text = value instanceof AstExprConstantString ? stringText(value) : undefined;
    return [{ path: at, ...(text === undefined ? {} : { text }) }, ...(value instanceof AstExprTable ? writtenIn(value, at) : [])];
  });

const placeOf = (given: GivenTable, { path, item, table }: TableEntry, from: number, to: number): NewPropertyPlace => ({
  newFrom: given.newFrom,
  definition: given.definition,
  path,
  siblings: table.items.flatMap((other) => (other === item ? [] : (nameOf(other) ?? []))),
  written: writtenIn(given.table),
  from,
  to,
});

function isSeparated({ item, table }: TableEntry, from: number, text: string): boolean {
  const before = table.items[table.items.indexOf(item) - 1];
  if (!before) return true;
  const { tokens } = readLuauTrivia(text, luauPositionOffset(before.value.location.end, text), from);
  return tokens.some(({ text }) => text === "," || text === ";");
}

function tokenAfter(from: number, text: string, length = FIRST_LENGTH_READ): string | undefined {
  const to = Math.min(from + length, text.length);
  const [token] = readLuauTrivia(text, from, to).tokens;
  if (to === text.length || (token && token.to < to)) return token?.text;
  return tokenAfter(from, text, length * 4);
}

function placedProperty(to: number, text: string): string {
  const next = tokenAfter(to, text);
  if (next === "=") return `${PLACED} `;
  return `${PLACED} = 1${next === undefined || ENDS_PROPERTY.has(next) ? "" : ","} `;
}

function placedValue(to: number, text: string): string {
  const next = tokenAfter(to, text);
  if (next === undefined || ENDS_PROPERTY.has(next)) return `${PLACED_VALUE} `;
  const lineEnd = text.indexOf("\n", to);
  const isBeforeProperty = (lineEnd >= 0 && isBlankOrComment(text.slice(to, lineEnd))) || (STARTS_NAME.test(next) && !RESERVED.has(next));
  return `${PLACED_VALUE}${isBeforeProperty ? "," : ""} `;
}

function isGivenToNew(tree: Tree, offset: number): boolean {
  let node: SyntaxNode | null = tree.resolveInner(offset, -1);
  while (node && !newGivenThis(node)) node = node.parent;
  return node !== null;
}

function parsePlaced<T>(tree: Tree, from: number, to: number, placed: string, text: string, uri: string | undefined, read: (tree: Tree, text: string) => T): T {
  const placedText = `${text.slice(0, from)}${placed}${text.slice(to)}`;
  const change = { fromA: from, toA: to, fromB: from, toB: from + placed.length };
  return parseSpeculatively(sharedSparkdownParser(uri), tree, change, placedText, (parsed) => read(parsed, placedText));
}

export function newPropertyPlaceAt(tree: Tree, offset: number, text: string, uri?: string): NewPropertyPlace | null {
  if (!isGivenToNew(tree, offset)) return null;
  const typed = TYPED_NAME.exec(text.slice(Math.max(0, offset - NAME_LENGTH_READ), offset))![0];
  if (STARTS_WITH_DIGIT.test(typed)) return null;
  const from = offset - typed.length;
  const to = offset + REST_OF_NAME.exec(text.slice(offset, offset + NAME_LENGTH_READ))![0].length;
  return parsePlaced(tree, from, to, placedProperty(to, text), text, uri, (placed, placedText) => {
    const given = givenTableAround(placed, from, placedText);
    const entry = given && entryIn(given.table, (item) => item.kind === TableItemKind.Record && nameOf(item) === PLACED);
    return entry && isSeparated(entry, from, placedText) ? placeOf(given, entry, from, to) : null;
  });
}

export function newPropertyValueAt(tree: Tree, { from, to }: { from: number; to: number }, text: string, uri?: string): NewPropertyValue | null {
  if (!isGivenToNew(tree, from)) return null;
  return parsePlaced(tree, from, to, placedValue(to, text), text, uri, (placed, placedText) => {
    const given = givenTableAround(placed, from, placedText);
    const entry = given && entryIn(given.table, ({ value }) => value instanceof AstExprGlobal && value.name === PLACED_VALUE);
    if (!entry || (entry.item.kind === TableItemKind.List && !isSeparated(entry, from, placedText))) return null;
    const key = segmentOf(entry.item);
    return key === undefined ? null : { ...placeOf(given, entry, from, to), key, isItem: nameOf(entry.item) === undefined };
  });
}

export function newPropertyKeyAt(tree: Tree, offset: number, text: string): NewPropertyKey | null {
  const given = givenTableAround(tree, offset, text);
  if (!given) return null;
  const offsetsOf = ({ begin, end }: Location) => ({ from: luauPositionOffset(begin, text), to: luauPositionOffset(end, text) });
  const entry = entryIn(given.table, (item) => {
    if (!item.key || nameOf(item) === undefined) return false;
    const { from, to } = offsetsOf(item.key.location);
    return from <= offset && offset <= to;
  });
  if (!entry) return null;
  const { from, to } = offsetsOf(entry.item.key!.location);
  return { ...placeOf(given, entry, from, to), key: nameOf(entry.item)! };
}

function assignsGlobal({ uri, tree, read, cache, text }: Required<ProgramScript> & { text: string }, name: string): boolean {
  const mayAssign = new RegExp(`(?:store|function)\\s+${name}|${name}\\s*(?:[-=,(:+*/\\\\%^]|\\.\\.)`, "u").test(text);
  return mayAssign && scriptLints(uri, { read }, tree, defineReader, undefined, cache).names.globals.some((global) => global.name === name);
}

const NOTHING_WRITTEN = { annotationOf: () => undefined, declaredValue: () => undefined, functionAt: () => undefined, makerOf: () => undefined, countsAt: () => undefined, makerCounts: () => undefined, countsNamed: () => [], givesFunctions: () => false };

export function kindSetByNew(
  program: SparkProgram,
  definitions: LiveInputs["definitions"],
  scripts: readonly ProgramScript[],
  uri: string,
  { newFrom, definition }: NewPropertyPlace,
): DefinedTarget | undefined {
  const written = scripts.flatMap(({ uri, tree, read, cache = new LuauDocumentCache() }) =>
    uri === BUILTINS_PRELUDE_URI ? [] : [{ uri, tree, read, cache, text: read(0, tree.length) }],
  );
  const script = written.find((script) => script.uri === uri);
  if (!script) return undefined;
  const { view, isType: isDefinedType } = programDefinitions(program, { definitions }, [], NOTHING_WRITTEN, () => undefined);
  const types = new Map<string, boolean>();
  const isType = (name: string): boolean => {
    const known = types.get(name) ?? (isDefinedType(name) && !written.some((script) => assignsGlobal(script, name)));
    types.set(name, known);
    return known;
  };
  const { tree, text, cache } = script;
  const { line, column } = luauOffsetPosition(newFrom, text, cache);
  const definitionReads = readDefinitionReads(tree, text, uri, isType, isSceneOf(program), unreadDefineLines, cache);
  return kindGivenProperties(
    { uri, version: 0, text, tree, mode: "nonstrict", cache, definitionReads },
    { view, isType },
    (type) => initsWrittenIn(written, isType)(type),
    { at: { line, character: column }, definition },
  );
}
