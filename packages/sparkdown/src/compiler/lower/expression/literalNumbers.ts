import {
  type AstExpr,
  AstExprBinary,
  AstExprConstantNumber,
  AstExprGroup,
  AstExprUnary,
  BinaryOp,
  UnaryOp,
} from "../../typecheck/luau/Ast";

export function literalNumber(
  expr: AstExpr,
  named: (expr: AstExpr) => number | null = () => null,
): number | null {
  if (expr instanceof AstExprConstantNumber) return expr.malformed ? null : expr.value;
  if (expr instanceof AstExprGroup) return literalNumber(expr.expr, named);
  if (expr instanceof AstExprUnary) {
    const operand = expr.op === UnaryOp.Minus ? literalNumber(expr.expr, named) : null;
    return operand === null ? null : -operand;
  }
  if (!(expr instanceof AstExprBinary)) return named(expr);
  const left = literalNumber(expr.left, named);
  const right = left === null ? null : literalNumber(expr.right, named);
  if (left === null || right === null) return null;
  switch (expr.op) {
    case BinaryOp.Add:
      return left + right;
    case BinaryOp.Sub:
      return left - right;
    case BinaryOp.Mul:
      return left * right;
    case BinaryOp.Div:
      return left / right;
    case BinaryOp.FloorDiv:
      return Math.floor(left / right);
    case BinaryOp.Mod:
      return left - Math.floor(left / right) * right;
    case BinaryOp.Pow:
      return left ** right;
    default:
      return null;
  }
}

export function staticNumberKey(key: AstExpr): number | null {
  const number = literalNumber(key);
  return number === null || Number.isNaN(number) ? null : number + 0;
}
