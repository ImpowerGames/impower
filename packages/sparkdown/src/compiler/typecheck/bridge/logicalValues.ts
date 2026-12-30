import {
  AstExprBinary,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprGroup,
  AstExprIfElse,
  AstExprIndexExpr,
  AstExprTable,
  AstExprTypeAssertion,
  AstTypeReference,
  AstTypeSingletonBool,
  AstTypeSingletonString,
  BinaryOp,
  TableItemKind,
  type AstExpr,
} from "../luau/Ast";

type Settled = "typed" | "untyped" | "word";

export type SettledParts = ReadonlyMap<AstExpr, Settled>;

const isLogical = (expr: AstExpr): expr is AstExprBinary => expr instanceof AstExprBinary && (expr.op === BinaryOp.And || expr.op === BinaryOp.Or);

export function branchesOf(expr: AstExpr): AstExpr[] {
  if (expr instanceof AstExprGroup) return [expr.expr];
  if (expr instanceof AstExprIfElse) return [expr.trueExpr, expr.falseExpr];
  if (expr instanceof AstExprTable) return expr.items.map(({ value }) => value);
  return isLogical(expr) ? [expr.left, expr.right] : [];
}

export function withBranches(expr: AstExpr, replaced: (branch: AstExpr) => AstExpr): AstExpr {
  const { location } = expr;
  if (expr instanceof AstExprGroup) return new AstExprGroup(location, replaced(expr.expr));
  if (expr instanceof AstExprIfElse) return new AstExprIfElse(location, expr.condition, expr.hasThen, replaced(expr.trueExpr), expr.hasElse, replaced(expr.falseExpr));
  if (expr instanceof AstExprTable) return new AstExprTable(location, expr.items.map((item) => ({ ...item, value: replaced(item.value) })));
  return isLogical(expr) ? new AstExprBinary(location, expr.op, replaced(expr.left), replaced(expr.right)) : expr;
}

export function mayGiveNil(expr: AstExpr): boolean {
  if (expr instanceof AstExprConstantNil) return true;
  if (expr instanceof AstExprTable) return false;
  return branchesOf(expr).slice(expr instanceof AstExprBinary && expr.op === BinaryOp.Or ? 1 : 0).some(mayGiveNil);
}

function operandsOf(expr: AstExpr): AstExpr[] {
  const branches = expr instanceof AstExprTable ? [] : branchesOf(expr);
  return branches.length > 0 ? branches.flatMap(operandsOf) : [expr];
}

export const givesFunctionByLogic = (expr: AstExpr): boolean => (isLogical(expr) ? operandsOf(expr).some((operand) => operand instanceof AstExprFunction) : !(expr instanceof AstExprTable) && branchesOf(expr).some(givesFunctionByLogic));

const isConstant = (expr: AstExpr): boolean => expr instanceof AstExprConstantBool || expr instanceof AstExprConstantNumber || expr instanceof AstExprConstantString;

export function settledParts(expr: AstExpr, keepsWords: boolean): SettledParts {
  const parts = new Map<AstExpr, Settled>();
  const settle = (at: AstExpr): void => {
    if (!isLogical(at)) return branchesOf(at).forEach(settle);
    const operands = operandsOf(at);
    const holdsFunction = operands.some((operand) => operand instanceof AstExprFunction);
    if (operands.some((operand) => operand instanceof AstExprTable) || (holdsFunction && operands.some(isConstant))) return void parts.set(at, "untyped");
    if (holdsFunction) return;
    parts.set(at, "typed");
    for (const operand of operands) {
      if (operand instanceof AstExprConstantBool || (keepsWords && operand instanceof AstExprConstantString)) parts.set(operand, "word");
    }
  };
  settle(expr);
  return parts;
}

export function withSettledParts(expr: AstExpr, keepsWords: boolean): AstExpr {
  const parts = settledParts(expr, keepsWords);
  if (parts.size === 0) return expr;
  const placed = (at: AstExpr): AstExpr => {
    const { location } = at;
    const settled = parts.get(at);
    if (settled === "word" && at instanceof AstExprConstantBool) return new AstExprTypeAssertion(location, at, new AstTypeSingletonBool(location, at.value));
    if (settled === "word" && at instanceof AstExprConstantString) return new AstExprTypeAssertion(location, at, new AstTypeSingletonString(location, at.value));
    if (settled === "untyped") return new AstExprTypeAssertion(location, at, new AstTypeReference(location, undefined, "any", undefined, location));
    if (settled !== "typed") return withBranches(at, placed);
    const table = new AstExprTable(location, [{ kind: TableItemKind.List, key: undefined, value: withBranches(at, placed) }]);
    return new AstExprIndexExpr(location, new AstExprGroup(location, table), new AstExprConstantNumber(location, 1));
  };
  return placed(expr);
}
