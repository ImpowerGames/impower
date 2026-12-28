import type { Tree } from "@lezer/common";
import { closeMatchDataOf, closeMatches } from "../../diagnostics/messageFormatting";
import { getDocumentLintFacts } from "../../lint/luauLintFacts";
import { isAuthoredLuauName } from "../../lint/luauNames";
import { unreadDefineLines } from "../../lower/define/unreadDefineLines";
import { isLuauFile } from "../../syntax/parser";
import { isLuauName, quoteLuauString } from "../../syntax/ruleNames";
import type { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import { readDocumentUnits } from "../../typecheck/bridge/LuauDocumentChecker";
import { armsBeside, isAlternatorExpr } from "../../typecheck/bridge/readLuauAst";
import { AstStatStoreAssign } from "../../typecheck/bridge/SparkdownReading";
import type { FieldOwner, UndeclaredProperty } from "../../typecheck/bridge/unitDiagnostics";
import {
  AstExprBinary,
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprTable,
  AstExprTypeAssertion,
  AstExprUnary,
  AstStatAssign,
  AstStatBlock,
  AstStatCompoundAssign,
  AstStatForIn,
  AstStatFunction,
  AstStatIf,
  AstStatRepeat,
  AstStatSparkdownStore,
  AstStatTypeAlias,
  AstStatWhile,
  AstTypeGroup,
  AstTypeOptional,
  AstTypeReference,
  AstTypeTable,
  AstTypeUnion,
  BinaryOp,
  TableItemKind,
  visitAst,
  type AstExpr,
  type AstNode,
  type AstType,
  type AstVisitor,
} from "../../typecheck/luau/Ast";
import type { SparkDiagnostic } from "../../types/diagnosticTypes";
import { oneOf } from "../statement/definitionProperties";
import { ITEM } from "../tables/definitionProperties";
import { definedTarget } from "./definitionReadings";

export interface StoreLevel {
  fields: ReadonlyMap<string, StoreLevel | undefined>;
  isList: boolean;
  item: StoreLevel | undefined;
  takesAnyName: boolean;
}

export interface Store {
  level: StoreLevel | undefined;
  isAnnotated: boolean;
}

interface FieldWrites {
  names: Set<string>;
  assigned: Set<string>;
  replaced: Set<string>;
  replacedStores: Set<string>;
  computed: Set<string>;
  computedStores: Set<string>;
  handed: Set<string>;
  handedStores: Set<string>;
  walked: Set<string>;
  walkedStores: Set<string>;
  placesTables: boolean;
  hasComputedElsewhere: boolean;
}

export interface FieldDocument {
  uri: string;
  tree: Tree;
  text: string;
  cache: LuauDocumentCache;
}

export interface StoreFields {
  isStore(name: string): boolean;
  isChecked(name: string): boolean;
  shapeOf(name: string): string | undefined;
  levelOf(value: AstExpr): Store | undefined;
  isAssigned(name: string, keys: readonly string[]): boolean;
  mayHold(owners: readonly FieldOwner[], key: string): boolean;
  mayGiveName(type: string, key: string): boolean;
  report(undeclared: UndeclaredProperty, code: string, written: string): Pick<SparkDiagnostic, "message" | "data"> | undefined;
}

const UNWRITABLE = /[\0\r\n]/;

const withoutBrackets = (expr: AstExpr): AstExpr => (expr instanceof AstExprGroup || expr instanceof AstExprTypeAssertion ? withoutBrackets(expr.expr) : expr);

function mergedLevels(levels: readonly (StoreLevel | undefined)[]): StoreLevel | undefined {
  const known = levels.filter((level) => level !== undefined);
  if (known.length === 0 || known.length < levels.length) return undefined;
  if (known.length === 1) return known[0];
  const names = new Set(known.flatMap(({ fields }) => [...fields.keys()]));
  const lists = known.filter(({ isList }) => isList);
  return {
    fields: new Map([...names].map((name) => [name, mergedLevels(known.flatMap(({ fields }) => (fields.has(name) ? [fields.get(name)] : [])))])),
    isList: lists.length > 0,
    item: mergedLevels(lists.map(({ item }) => item)),
    takesAnyName: known.some(({ takesAnyName }) => takesAnyName),
  };
}

function valueLevel(value: AstExpr): StoreLevel | undefined {
  if (value instanceof AstExprGroup) return valueLevel(value.expr);
  if (!(value instanceof AstExprTable) || value.items.length === 0) return undefined;
  const fields = new Map<string, StoreLevel | undefined>();
  const items: (StoreLevel | undefined)[] = [];
  let takesAnyName = false;
  for (const { kind, key, value: held } of value.items) {
    if (kind === TableItemKind.List || key instanceof AstExprConstantNumber) items.push(valueLevel(held));
    else if (key instanceof AstExprConstantString && !UNWRITABLE.test(key.value)) fields.set(key.value, valueLevel(held));
    else takesAnyName = true;
  }
  return { fields, isList: items.length > 0, item: mergedLevels(items), takesAnyName };
}

const isPlainType = (type: AstType | undefined, name: string): boolean => type instanceof AstTypeReference && !type.prefix && type.name === name;

function typeLevel(type: AstType, aliases: ReadonlyMap<string, AstStatTypeAlias>, within: readonly string[] = []): StoreLevel | undefined {
  if (type instanceof AstTypeGroup) return typeLevel(type.type, aliases, within);
  if (type instanceof AstTypeUnion) {
    const isNil = (part: AstType) => part instanceof AstTypeOptional || isPlainType(part, "nil");
    return mergedLevels(type.types.filter((part) => !isNil(part)).map((part) => typeLevel(part, aliases, within)));
  }
  if (type instanceof AstTypeReference) {
    const alias = type.prefix || within.includes(type.name) ? undefined : aliases.get(type.name);
    return alias && alias.generics.length + alias.genericPacks.length === 0 ? typeLevel(alias.type, aliases, [...within, type.name]) : undefined;
  }
  if (!(type instanceof AstTypeTable) || type.props.some(({ name }) => UNWRITABLE.test(name))) return undefined;
  const { props, indexer } = type;
  const isList = indexer !== undefined && isPlainType(indexer.indexType, "number");
  return {
    fields: new Map(props.map((prop) => [prop.name, typeLevel(prop.type, aliases, within)])),
    isList,
    item: isList ? typeLevel(indexer.resultType, aliases, within) : undefined,
    takesAnyName: indexer !== undefined && !isList,
  };
}

function levelLines({ fields, isList, item, takesAnyName }: StoreLevel): string[] {
  const lines = [...fields].flatMap(([name, level]) => (level ? [`N${name}`, ...levelLines(level)] : [`P${name}`]));
  if (isList) lines.push("I", ...(item ? levelLines(item) : ["O", "E"]));
  if (takesAnyName) lines.push("O");
  return [...lines, "E"];
}

type StoreStatement = AstStatStoreAssign | AstStatSparkdownStore;

const isStoreStatement = (node: AstNode): node is StoreStatement => node instanceof AstStatStoreAssign || node instanceof AstStatSparkdownStore;

const storesRead = new WeakMap<AstStatBlock, ReadonlyMap<string, readonly Store[]>>();

function storesIn(prelude: AstStatBlock): ReadonlyMap<string, readonly Store[]> {
  let found = storesRead.get(prelude);
  if (found) return found;
  const stores = new Map<string, Store[]>();
  const aliases = new Map(prelude.body.flatMap((stat) => (stat instanceof AstStatTypeAlias ? [[stat.name, stat] as const] : [])));
  for (const stat of prelude.body) {
    if (!isStoreStatement(stat)) continue;
    stat.vars.forEach(({ name }, at) => {
      const value = stat.values[at];
      const annotation = stat.annotations[at] ?? (value instanceof AstExprTypeAssertion ? value.annotation : undefined);
      const store = { level: annotation ? typeLevel(annotation, aliases) : value && valueLevel(value), isAnnotated: annotation !== undefined };
      stores.set(name, [...(stores.get(name) ?? []), store]);
    });
  }
  storesRead.set(prelude, (found = stores));
  return found;
}

const newWrites = (): FieldWrites => ({
  names: new Set(),
  assigned: new Set(),
  replaced: new Set(),
  replacedStores: new Set(),
  computed: new Set(),
  computedStores: new Set(),
  handed: new Set(),
  handedStores: new Set(),
  walked: new Set(),
  walkedStores: new Set(),
  placesTables: false,
  hasComputedElsewhere: false,
});

function isWrittenOut(value: AstExpr): boolean {
  if (value instanceof AstExprGroup) return isWrittenOut(value.expr);
  if (value instanceof AstExprTable) return value.items.every((item) => (item.kind === TableItemKind.List || item.key instanceof AstExprConstantNumber ? isWrittenOut(item.value) : item.key instanceof AstExprConstantString));
  return [AstExprConstantNil, AstExprConstantBool, AstExprConstantNumber, AstExprConstantString, AstExprFunction].some((kind) => value instanceof kind);
}

type Place = { key: string } | { store: string } | undefined;

function placeOf(expr: AstExpr): Place {
  const place = withoutBrackets(expr);
  if (place instanceof AstExprGlobal) return { store: place.name };
  if (place instanceof AstExprIndexName) return { key: place.index };
  if (!(place instanceof AstExprIndexExpr)) return undefined;
  return place.index instanceof AstExprConstantString ? { key: place.index.value } : placeOf(place.expr);
}

function isItem(expr: AstExpr): boolean {
  const place = withoutBrackets(expr);
  return place instanceof AstExprIndexExpr && !(place.index instanceof AstExprConstantString);
}

const ADDS_ANY_NAME: ReadonlySet<string> = new Set(["rawset", "setmetatable"]);
const READS_ITEMS: ReadonlySet<string> = new Set(["pairs", "ipairs", "next"]);

const isCallTo = (func: AstExpr, names: ReadonlySet<string>): boolean => func instanceof AstExprGlobal && names.has(func.name);

function onlyRead(node: AstNode): AstExpr[] {
  if (node instanceof AstExprUnary) return [node.expr];
  if (node instanceof AstExprBinary && node.op !== BinaryOp.And && node.op !== BinaryOp.Or) return [node.left, node.right];
  return node instanceof AstStatIf || node instanceof AstStatWhile || node instanceof AstStatRepeat ? [node.condition] : [];
}

function readWrites(root: AstNode): FieldWrites {
  const writes = newWrites();
  const settled = new Set<AstNode>();
  const settle = (expr: AstExpr) => {
    for (let at = expr; ; at = at.expr) {
      settled.add(at);
      if (!(at instanceof AstExprGroup || at instanceof AstExprTypeAssertion)) return;
    }
  };
  const mark = (expr: AstExpr, keys: Set<string>, stores: Set<string>) => {
    const place = placeOf(expr);
    if (place) "key" in place ? keys.add(place.key) : stores.add(place.store);
    return place;
  };
  const walk = (values: readonly AstExpr[]) => {
    for (const value of values) {
      mark(value, writes.walked, writes.walkedStores);
      settle(value);
    }
  };
  const write = (target: AstExpr, value: AstExpr | undefined, addsField: boolean) => {
    settle(target);
    const isKnownValue = value !== undefined && isWrittenOut(value);
    if (target instanceof AstExprIndexExpr && !(target.index instanceof AstExprConstantString)) {
      if (isKnownValue && target.index instanceof AstExprConstantNumber) return;
      if (value && placeOf(value)) writes.placesTables = true;
      if (!mark(target.expr, writes.computed, writes.computedStores) || isItem(target.expr)) writes.hasComputedElsewhere = true;
      return;
    }
    const place = placeOf(target);
    if (addsField && place && "key" in place) {
      writes.names.add(place.key);
      writes.assigned.add(place.key);
    }
    if (!isKnownValue) mark(target, writes.replaced, writes.replacedStores);
  };
  const visitor: AstVisitor = {
    visit(node) {
      if (isAlternatorExpr(node)) {
        const { condition, arms = [] } = armsBeside(node) ?? {};
        if (condition) visitAst(condition.expr, visitor);
        for (const { block } of arms) visitAst(block, visitor);
      }
      if (isStoreStatement(node)) node.vars.forEach(settle);
      else if (node instanceof AstStatAssign) node.vars.forEach((target, at) => write(target, node.values[at], true));
      else if (node instanceof AstStatCompoundAssign) write(node.variable, undefined, false);
      else if (node instanceof AstStatFunction) {
        if (node.name instanceof AstExprIndexName) {
          writes.names.add(node.name.index);
          writes.assigned.add(node.name.index);
        }
        settle(node.name);
      } else if (node instanceof AstExprTable) {
        for (const { key, value } of node.items) {
          if (!(key instanceof AstExprConstantString)) continue;
          writes.names.add(key.value);
          if (!isWrittenOut(value)) writes.replaced.add(key.value);
        }
      } else if (node instanceof AstExprCall) {
        if (isCallTo(node.func, ADDS_ANY_NAME)) writes.hasComputedElsewhere = true;
        if (isCallTo(node.func, READS_ITEMS)) walk(node.args);
        settle(node.func);
      } else if (node instanceof AstStatForIn) walk(node.values);
      else onlyRead(node).forEach(settle);
      if (node instanceof AstExprIndexName || node instanceof AstExprIndexExpr) {
        if (!(node instanceof AstExprIndexName && node.op === ":")) settle(node.expr);
      } else if (!(node instanceof AstExprGlobal)) return true;
      if (!settled.has(node)) mark(node, writes.handed, writes.handedStores);
      return true;
    },
  };
  visitAst(root, visitor);
  return writes;
}

function joinWrites(into: FieldWrites, from: FieldWrites): void {
  for (const part of ["names", "assigned", "replaced", "replacedStores", "computed", "computedStores", "handed", "handedStores", "walked", "walkedStores"] as const) for (const name of from[part]) into[part].add(name);
  into.placesTables ||= from.placesTables;
  into.hasComputedElsewhere ||= from.hasComputedElsewhere;
}

const writesOf = new WeakMap<AstNode, FieldWrites>();

function writesIn(root: AstNode): FieldWrites {
  let found = writesOf.get(root);
  if (!found) writesOf.set(root, (found = readWrites(root)));
  return found;
}

const documentWrites = new WeakMap<Tree, FieldWrites>();

function factsIn({ uri, tree, text, cache }: FieldDocument) {
  const read = readDocumentUnits(tree, text, isLuauFile(uri), cache);
  return { read, facts: getDocumentLintFacts(tree, text, cache.lineIndex(text).starts, read, cache, unreadDefineLines) };
}

const definitionsWritten = new WeakMap<Tree, ReadonlySet<string>>();

function definitionsIn(document: FieldDocument): ReadonlySet<string> {
  const { tree, text } = document;
  let found = definitionsWritten.get(tree);
  if (found) return found;
  const targets = factsIn(document).facts.defines.flatMap((define) => definedTarget(define, (from, to) => text.slice(from, to)) ?? []);
  definitionsWritten.set(tree, (found = new Set(targets.map(({ type, name }) => `${type}.${name}`))));
  return found;
}

function writesInDocument(document: FieldDocument): FieldWrites {
  const { tree } = document;
  let found = documentWrites.get(tree);
  if (found) return found;
  const { read, facts } = factsIn(document);
  found = newWrites();
  const withArms = [...read.flows, ...read.emptyFlows].flatMap((flow) => flow.withArms ?? []);
  for (const { root } of [...facts.roots, ...withArms]) for (const node of root instanceof AstStatBlock ? root.body : [root]) joinWrites(found, writesIn(node));
  for (const expr of [...facts.defineValues, ...facts.displayed.map(({ expr }) => expr)]) joinWrites(found, writesIn(expr));
  documentWrites.set(tree, found);
  return found;
}

const pathText = (name: string, path: readonly string[]): string =>
  path.reduce((text, part) => (part === ITEM ? `${text}[1]` : isLuauName(part) ? `${text}.${part}` : `${text}[${quoteLuauString(part)}]`), name);

const levelAt = (level: StoreLevel | undefined, path: readonly string[]): StoreLevel | undefined =>
  path.reduce<StoreLevel | undefined>((at, part) => (part === ITEM && at?.isList ? at.item : at?.fields.get(part)), level);

const HOLDS_STORE = /\bstore\b/;

export function readStoreFields(documents: readonly FieldDocument[], isOtherName: (name: string) => boolean): StoreFields {
  const declared = new Map<string, readonly Store[]>();
  for (const { uri, tree, text, cache } of documents) {
    if (isLuauFile(uri) || !HOLDS_STORE.test(text)) continue;
    for (const [name, stores] of storesIn(readDocumentUnits(tree, text, false, cache).prelude.root)) declared.set(name, [...(declared.get(name) ?? []), ...stores]);
  }
  let written: FieldWrites | undefined;
  const writes = (): FieldWrites => {
    if (!written) {
      written = newWrites();
      for (const document of documents) joinWrites(written, writesInDocument(document));
      const { replaced, replacedStores, computed, computedStores, placesTables } = written;
      written.hasComputedElsewhere ||= (placesTables && computed.size > 0) || [...computed].some((key) => replaced.has(key)) || [...computedStores].some((name) => replacedStores.has(name));
    }
    return written;
  };
  const only = (name: string): Store | undefined => {
    const stores = declared.get(name);
    return stores?.length === 1 && !isOtherName(name) ? stores[0] : undefined;
  };
  const mayTake = (name: string, path: readonly string[], key: string): boolean => {
    const store = only(name);
    if (!store) return true;
    if (store.isAnnotated) return false;
    const { names, replaced, replacedStores, computed, computedStores, handed, handedStores, walked, walkedStores, hasComputedElsewhere } = writes();
    if (names.has(key) || replacedStores.has(name) || computedStores.has(name) || replaced.has(name)) return true;
    if (store.level && !levelAt(store.level, path)) return true;
    const keys = path.filter((part) => part !== ITEM);
    if (keys.some((part) => replaced.has(part) || computed.has(part))) return true;
    const isHanded = handedStores.has(name) || keys.some((part) => handed.has(part));
    if (isHanded && path.includes(ITEM)) return true;
    return hasComputedElsewhere && (isHanded || walkedStores.has(name) || keys.some((part) => walked.has(part)));
  };
  const levelOf = (value: AstExpr): Store | undefined => {
    const place = withoutBrackets(value);
    if (place instanceof AstExprGlobal) return only(place.name);
    if (place instanceof AstExprTable) return { level: valueLevel(place), isAnnotated: false };
    const holder = place instanceof AstExprIndexName ? levelOf(place.expr) : undefined;
    return holder && place instanceof AstExprIndexName ? { ...holder, level: holder.level?.fields.get(place.index) } : undefined;
  };
  return {
    levelOf,
    isStore: (name) => declared.has(name),
    isChecked: (name) => only(name)?.level !== undefined,
    shapeOf: (name) => {
      const level = only(name)?.level;
      return level && `${["S", ...levelLines(level)].join("\n")}\n`;
    },
    isAssigned: (name, keys) => {
      const { assigned, computed, computedStores } = writes();
      return computedStores.has(name) || keys.some((key) => assigned.has(key) || computed.has(key));
    },
    mayHold: (owners, key) => {
      const stores = owners.filter(({ name }) => declared.has(name));
      return stores.length > 0 && stores.every(({ name, path }) => mayTake(name, path, key));
    },
    mayGiveName: (type, key) => {
      const { names, computedStores, handedStores, hasComputedElsewhere } = writes();
      const isWritten = names.has(key) || computedStores.has(type) || (hasComputedElsewhere && handedStores.has(type));
      return isWritten || documents.some((document) => definitionsIn(document).has(`${type}.${key}`));
    },
    report: ({ type: name, path, key }, code, text) => {
      if (!isAuthoredLuauName(key) || mayTake(name, path, key)) return undefined;
      const problem = code === "CannotExtendTable" ? `Cannot add property \`${key}\` to store \`${pathText(name, path)}\`` : `Key \`${key}\` not found in table \`${pathText(name, path)}\``;
      const inBrackets = text !== key;
      const near = closeMatches(key, levelAt(only(name)?.level, path)?.fields.keys() ?? []);
      const [match, ...others] = inBrackets ? near.map(quoteLuauString) : near.filter(isLuauName);
      if (match === undefined) return { message: problem };
      const keys = inBrackets ? near : [match, ...others];
      return { message: `${problem}. Did you mean ${oneOf(keys)}?`, data: { ...closeMatchDataOf(key, match, others), expect: text } };
    },
  };
}
