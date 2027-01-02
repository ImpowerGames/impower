import type { Tree } from "@lezer/common";
import type { ConfigField, ConfigValue } from "../../lower/define/configDefineReading";
import { listedKeyframes } from "../../lower/define/definitionShape";
import { topLevelNodes } from "../../syntax/cstTraversal";
import { isLuauFile } from "../../syntax/parser";
import { typedDefines } from "../../typecheck/bridge/annotationTypes";
import {
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprGroup,
  AstExprUnary,
  UnaryOp,
  type AstExpr,
} from "../../typecheck/luau/Ast";
import { sparkdownValue } from "../../typecheck/luau/AstUtils";
import { AstStatStoreAssign } from "../../typecheck/bridge/SparkdownReading";
import { readDocumentUnits, type LuauUnit } from "../../typecheck/bridge/LuauDocumentChecker";
import { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import { type DeclaredValue, ITEM, ITEM_TYPE, OPEN_KEY, type WrittenTypes } from "../tables/definitionProperties";
import { definitionReading } from "./definitionReadings";

const placeOf = (type: string, name: string, path: readonly string[], amended: boolean): string => JSON.stringify([type, name, amended, ...path]);

const annotationsRead = new WeakMap<Tree, ReadonlyMap<string, string>>();

export type AnnotationsByPlace = ReadonlyMap<string, string>;

export interface BuiltinTypes {
  annotations: AnnotationsByPlace;
  declares: LuauUnit;
}

export function annotationsIn(tree: Tree, text: string, cache: LuauDocumentCache): AnnotationsByPlace {
  let found = annotationsRead.get(tree);
  if (found) return found;
  const annotations = new Map<string, string>();
  for (const define of typedDefines(tree, text)) {
    const reading = definitionReading(define, tree, text, cache);
    const { target, amends } = reading;
    if (!target) continue;
    const readFields = (fields: readonly ConfigField[], path: readonly string[]) => {
      for (const field of fields) {
        if (field.kind === "pending") continue;
        const at = [...path, field.kind === "field" ? field.key : ITEM];
        const annotation = reading.annotations.get(field);
        const place = placeOf(target.type, target.name, field.kind === "item" && field.number !== 0 ? [...at, ITEM_TYPE] : at, amends);
        if (annotation && !annotations.has(place)) annotations.set(place, annotation.text);
        if (field.value.kind === "table") readFields(field.value.fields, at);
      }
    };
    readFields(reading.fields, []);
    for (const { level, text } of reading.openAnnotations) {
      const place = placeOf(target.type, target.name, [...level, OPEN_KEY], amends);
      if (!annotations.has(place)) annotations.set(place, text);
    }
  }
  annotationsRead.set(tree, (found = annotations));
  return found;
}

export const holdsNumber = (expr: AstExpr): boolean =>
  expr instanceof AstExprConstantString && expr.value.trim() !== "" && Number.isFinite(Number(expr.value));

export function literalType(expr: AstExpr): string | undefined {
  if (expr instanceof AstExprGroup) return literalType(expr.expr);
  if (expr instanceof AstExprUnary && expr.op === UnaryOp.Minus) return literalType(expr.expr);
  if (expr instanceof AstExprConstantNumber) return "n";
  if (expr instanceof AstExprConstantBool) return "b";
  if (expr instanceof AstExprConstantString) return "s";
  if (expr instanceof AstExprConstantNil) return "nil";
  return sparkdownValue(expr)?.type === "storyText" ? "t" : undefined;
}

function literalTypes(value: ConfigValue): string | undefined {
  if (value.kind === "scalar") {
    const type = literalType(value.expr);
    return type === "nil" ? undefined : type;
  }
  const items = value.fields.map((field) => (field.kind === "item" && !field.misread && field.value.kind === "scalar" ? literalType(field.value.expr) : undefined));
  return items.length > 0 && items.every((item) => item !== undefined && item !== "nil") ? `l${[...new Set(items)].sort().join("")}` : undefined;
}

const NEXT_TYPE = "\u0001";

const DECLARES = /\bdeclare\b/;

type DeclaredValues = ReadonlyMap<string, DeclaredValue>;

const declaredRead = new WeakMap<Tree, DeclaredValues>();

export function declaredValuesIn(tree: Tree, text: string, cache: LuauDocumentCache): DeclaredValues {
  let found = declaredRead.get(tree);
  if (found) return found;
  const values = new Map<string, DeclaredValue>();
  const joined = (left: string | undefined, right: string | undefined) => left && right && [...new Set([left, right].flatMap((types) => types.split(NEXT_TYPE)))].sort().join(NEXT_TYPE);
  for (const define of topLevelNodes(tree)) {
    if (define.name !== "LuauDefine" || !DECLARES.test(text.slice(define.from, define.to))) continue;
    const { target, amends, fields, movedBy } = definitionReading(define, tree, text, cache);
    if (!target || !amends) continue;
    const declared = new Map<string, DeclaredValue>();
    const readFields = (fields: readonly ConfigField[], path: readonly string[], isDeclared: boolean) => {
      for (const field of fields) {
        if (field.kind === "pending") continue;
        const at = [...path, field.kind === "field" ? field.key : ITEM];
        const isDeclaredHere = isDeclared || (field.kind === "field" && field.declared !== undefined);
        const value = listedKeyframes(target.type, at, field.value);
        const place = placeOf(target.type, target.name, at, true);
        if (isDeclaredHere) {
          const type = literalTypes(value);
          const earlier = declared.get(place);
          declared.set(place, earlier ? { ...earlier, type: joined(earlier.type, type) } : { text: text.slice(value.span.from + movedBy.offset, value.span.to + movedBy.offset).trim(), type });
        }
        if (value.kind === "table") readFields(value.fields, at, isDeclaredHere);
      }
    };
    readFields(fields, [], false);
    for (const [place, value] of declared) if (!values.has(place)) values.set(place, value);
  }
  declaredRead.set(tree, (found = values));
  return found;
}

export interface StoreValue {
  type: string | undefined;
  holdsNumber: boolean;
}

const storesRead = new WeakMap<Tree, ReadonlyMap<string, StoreValue>>();

function storeValuesIn(tree: Tree, text: string, cache: LuauDocumentCache): ReadonlyMap<string, StoreValue> {
  let found = storesRead.get(tree);
  if (found) return found;
  const values = new Map<string, StoreValue>();
  for (const stat of readDocumentUnits(tree, text, false, cache).prelude.root.body) {
    if (!(stat instanceof AstStatStoreAssign)) continue;
    for (const [at, target] of stat.vars.entries()) {
      const value = stat.values[at];
      if (value && !values.has(target.name)) values.set(target.name, { type: literalType(value), holdsNumber: holdsNumber(value) });
    }
  }
  storesRead.set(tree, (found = values));
  return found;
}

export interface StoringDocument {
  uri: string;
  tree: Tree;
  text: string;
  cache: LuauDocumentCache;
}

export function storeValues(documents: readonly StoringDocument[]): (name: string) => StoreValue | undefined {
  const storing = documents.filter(({ uri, text }) => !isLuauFile(uri) && /\bstore\b/.test(text));
  return (name) => storing.map(({ tree, text, cache }) => storeValuesIn(tree, text, cache).get(name)).find((value) => value !== undefined);
}

export interface WrittenPlaces {
  uri: string;
  annotations: AnnotationsByPlace;
  declared?: DeclaredValues;
}

export function writtenTypes(documents: readonly WrittenPlaces[]): WrittenTypes {
  const annotated = documents.filter(({ annotations }) => annotations.size > 0);
  const declaring = documents.flatMap(({ declared }) => (declared?.size ? [declared] : []));
  return {
    annotationOf(type, name, path, amended) {
      if (annotated.length === 0) return undefined;
      const place = placeOf(type, name, path, amended);
      for (const { uri, annotations } of annotated) {
        const written = annotations.get(place);
        if (written !== undefined) return `${uri}\u0002${written}`;
      }
      return undefined;
    },
    declaredValue(type, name, path) {
      if (declaring.length === 0) return undefined;
      const place = placeOf(type, name, path, true);
      return declaring.find((values) => values.has(place))?.get(place);
    },
  };
}
