import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import {
  AstExprBinary,
  AstExprCall,
  AstExprConstantString,
  AstExprError,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIfElse,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprLocal,
  AstExprSparkdownNew,
  AstExprSparkdownPicture,
  AstExprTable,
  AstExprTypeAssertion,
  AstExprVarargs,
  AstLocal,
  AstStatAssign,
  AstStatCompoundAssign,
  AstStatFunction,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatSparkdownExplicit,
  AstStatSparkdownStore,
  BinaryOp,
  type AstExpr,
  type AstStat,
} from "../luau/Ast";
import type { Location } from "../luau/Location";
import type { LuauDocumentCache } from "./luauDocumentCache";
import { luauPositionOffset, readLuauBlock, readLuauExpression, readLuauExpressionAfter } from "./readLuauAst";

export interface LuauNamePath {
  name: string;
  from: number;
  keys: string[];
}

export type LuauValueShape =
  | { kind: "table"; fields: { key: string; value: LuauValueShape }[] }
  | { kind: "path"; path: LuauNamePath }
  | { kind: "instance"; path: LuauNamePath }
  | { kind: "either"; values: LuauValueShape[] }
  | { kind: "function" }
  | { kind: "data" }
  | { kind: "unknown" };

export interface LuauWrite {
  target: LuauNamePath;
  value: LuauValueShape;
}

type OffsetOf = (location: Location) => number;

const UNKNOWN: LuauValueShape = { kind: "unknown" };

const FUNCTION: LuauValueShape = { kind: "function" };

const utf8Decoder = new TextDecoder("utf-8", { ignoreBOM: true });

export const stringText = (expr: AstExprConstantString): string =>
  utf8Decoder.decode(Uint8Array.from(expr.value, (byte) => byte.charCodeAt(0)));

function pathOf(expr: AstExpr, offsetOf: OffsetOf): LuauNamePath | null {
  if (expr instanceof AstExprGroup) return pathOf(expr.expr, offsetOf);
  if (expr instanceof AstExprGlobal) return { name: expr.name, from: offsetOf(expr.location), keys: [] };
  if (expr instanceof AstExprLocal) return { name: expr.local.name, from: offsetOf(expr.location), keys: [] };
  const key =
    expr instanceof AstExprIndexName
      ? expr.index
      : expr instanceof AstExprIndexExpr && expr.index instanceof AstExprConstantString
        ? stringText(expr.index)
        : undefined;
  if (key === undefined) return null;
  const owner = pathOf((expr as AstExprIndexName | AstExprIndexExpr).expr, offsetOf);
  return owner && { ...owner, keys: [...owner.keys, key] };
}

function shapeOf(expr: AstExpr | undefined, offsetOf: OffsetOf): LuauValueShape {
  if (!expr) return UNKNOWN;
  if (expr instanceof AstExprGroup || expr instanceof AstExprTypeAssertion) return shapeOf(expr.expr, offsetOf);
  if (expr instanceof AstExprSparkdownPicture) return shapeOf(expr.base, offsetOf);
  if (expr instanceof AstExprFunction) return FUNCTION;
  if (expr instanceof AstExprTable) {
    const fields = expr.items.flatMap(({ key, value }) =>
      key instanceof AstExprConstantString ? [{ key: stringText(key), value: shapeOf(value, offsetOf) }] : [],
    );
    return { kind: "table", fields };
  }
  if (expr instanceof AstExprIfElse) {
    return { kind: "either", values: [shapeOf(expr.trueExpr, offsetOf), shapeOf(expr.falseExpr, offsetOf)] };
  }
  if (expr instanceof AstExprBinary && (expr.op === BinaryOp.Or || expr.op === BinaryOp.And)) {
    const right = shapeOf(expr.right, offsetOf);
    return expr.op === BinaryOp.And ? right : { kind: "either", values: [shapeOf(expr.left, offsetOf), right] };
  }
  if (expr instanceof AstExprSparkdownNew) {
    const [name, ...keys] = expr.kindName ? [expr.kindName, expr.className] : [expr.className];
    if (!name) return UNKNOWN;
    return { kind: "instance", path: { name, from: offsetOf(expr.classNameLocation), keys } };
  }
  const path = pathOf(expr, offsetOf);
  if (path) return { kind: "path", path };
  const opaque =
    expr instanceof AstExprCall ||
    expr instanceof AstExprIndexExpr ||
    expr instanceof AstExprIndexName ||
    expr instanceof AstExprVarargs ||
    expr instanceof AstExprError;
  return opaque ? UNKNOWN : { kind: "data" };
}

function targetOf(target: AstExpr | AstLocal, offsetOf: OffsetOf): LuauNamePath | null {
  return target instanceof AstLocal
    ? { name: target.name, from: offsetOf(target.location), keys: [] }
    : pathOf(target, offsetOf);
}

function writesOf(statement: AstStat, offsetOf: OffsetOf): LuauWrite[] {
  if (statement instanceof AstStatSparkdownExplicit) return writesOf(statement.statement, offsetOf);
  if (statement instanceof AstStatFunction || statement instanceof AstStatLocalFunction) {
    const target = targetOf(statement.name, offsetOf);
    return target ? [{ target, value: FUNCTION }] : [];
  }
  if (statement instanceof AstStatCompoundAssign) {
    const target = targetOf(statement.variable, offsetOf);
    return target ? [{ target, value: { kind: "data" } }] : [];
  }
  if (
    !(statement instanceof AstStatLocal) &&
    !(statement instanceof AstStatAssign) &&
    !(statement instanceof AstStatSparkdownStore)
  ) {
    return [];
  }
  const targets: readonly (AstExpr | AstLocal)[] = statement.vars;
  return targets.flatMap((variable, index) => {
    const target = targetOf(variable, offsetOf);
    return target ? [{ target, value: shapeOf(statement.values[index], offsetOf) }] : [];
  });
}

const offsetsIn =
  (documentText: string, cache: LuauDocumentCache | undefined): OffsetOf =>
  (location) =>
    luauPositionOffset(location.begin, documentText, cache);

export function readLuauWrites(statement: SyntaxNodeLike, documentText: string, cache?: LuauDocumentCache): LuauWrite[] {
  const offsetOf = offsetsIn(documentText, cache);
  return readLuauBlock([statement], documentText, false, {}, cache).root.body.flatMap((read) => writesOf(read, offsetOf));
}

export function readLuauValueShape(
  nodes: readonly SyntaxNodeLike[],
  documentText: string,
  cache?: LuauDocumentCache,
): LuauValueShape {
  return nodes.length === 0
    ? UNKNOWN
    : shapeOf(readLuauExpression(nodes, documentText, cache).expr, offsetsIn(documentText, cache));
}

export function readLuauStringKey(
  nodes: readonly SyntaxNodeLike[],
  documentText: string,
  cache?: LuauDocumentCache,
): string | undefined {
  const { expr, errors } = readLuauExpression(nodes, documentText, cache);
  return errors.length === 0 && expr instanceof AstExprConstantString ? stringText(expr) : undefined;
}

export function readLuauNamePath(text: string, from: number): LuauNamePath | null {
  const { expr, errors } = readLuauExpressionAfter(0, text, text.length);
  const path = errors.length === 0 ? pathOf(expr, offsetsIn(text, undefined)) : null;
  return path && { ...path, from: path.from + from };
}
