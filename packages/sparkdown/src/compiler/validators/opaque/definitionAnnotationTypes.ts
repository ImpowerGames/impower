import type { SyntaxNode, Tree } from "@lezer/common";
import type { ConfigField, ConfigValue } from "../../lower/define/configDefineReading";
import { listedKeyframes } from "../../lower/define/definitionShape";
import { amendModeOf, KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { topLevelNodes } from "../../syntax/cstTraversal";
import { defineHeader, defineKindNode } from "../../syntax/defineSyntax";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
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
import type { LuauUnit } from "../../typecheck/bridge/LuauDocumentChecker";
import { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import { type DeclaredValue, ITEM, OPEN_KEY, type WrittenTypes } from "../tables/definitionProperties";
import { definitionReading } from "./definitionReadings";

type Read = (from: number, to: number) => string;

export interface DefinedTarget {
  type: string;
  name: string;
}

export function definedTarget(define: SyntaxNode, read: Read): DefinedTarget | undefined {
  const header = defineHeader(define);
  const written = header && getDescendent("LuauDefineName", header);
  if (!written) return undefined;
  const name = read(written.from, written.to).trim();
  const kind = defineKindNode(define);
  return kind ? { type: read(kind.from, kind.to).trim(), name } : { type: name, name: KIND_DEFAULTS };
}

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
  const read: Read = (from, to) => text.slice(from, to);
  for (const define of typedDefines(tree, text)) {
    const target = definedTarget(define, read);
    if (!target) continue;
    const amended = amendModeOf(define, read) !== undefined;
    const reading = definitionReading(define, tree, text, cache);
    const readFields = (fields: readonly ConfigField[], path: readonly string[]) => {
      for (const field of fields) {
        if (field.kind === "pending") continue;
        const at = [...path, field.kind === "field" ? field.key : ITEM];
        const annotation = reading.annotations.get(field);
        const place = placeOf(target.type, target.name, at, amended);
        if (annotation && !annotations.has(place)) annotations.set(place, annotation.text);
        if (field.value.kind === "table") readFields(field.value.fields, at);
      }
    };
    readFields(reading.fields, []);
    for (const { level, text } of reading.openAnnotations) {
      const place = placeOf(target.type, target.name, [...level, OPEN_KEY], amended);
      if (!annotations.has(place)) annotations.set(place, text);
    }
  }
  annotationsRead.set(tree, (found = annotations));
  return found;
}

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

const DECLARES = /\bdeclare\b/;

type DeclaredValues = ReadonlyMap<string, DeclaredValue>;

const declaredRead = new WeakMap<Tree, DeclaredValues>();

export function declaredValuesIn(tree: Tree, text: string, cache: LuauDocumentCache): DeclaredValues {
  let found = declaredRead.get(tree);
  if (found) return found;
  const values = new Map<string, DeclaredValue>();
  const read: Read = (from, to) => text.slice(from, to);
  for (const define of topLevelNodes(tree)) {
    if (define.name !== "LuauDefine" || !DECLARES.test(read(define.from, define.to)) || amendModeOf(define, read) === undefined) continue;
    const target = definedTarget(define, read);
    if (!target) continue;
    const { fields, movedBy } = definitionReading(define, tree, text, cache);
    const readFields = (fields: readonly ConfigField[], path: readonly string[], isDeclared: boolean) => {
      for (const field of fields) {
        if (field.kind !== "field") continue;
        const at = [...path, field.key];
        const isDeclaredHere = isDeclared || field.declared !== undefined;
        const value = listedKeyframes(target.type, at, field.value);
        const place = placeOf(target.type, target.name, at, true);
        if (isDeclaredHere && !values.has(place)) {
          values.set(place, { text: read(value.span.from + movedBy.offset, value.span.to + movedBy.offset).trim(), type: literalTypes(value) });
        }
        if (value.kind === "table") readFields(value.fields, at, isDeclaredHere);
      }
    };
    readFields(fields, [], false);
  }
  declaredRead.set(tree, (found = values));
  return found;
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
