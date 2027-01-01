import { globalsIn } from "../typecheck/bridge/definitionShapes";
import type { ShownParts } from "../typecheck/bridge/luauDocumentCache";
import { armsBeside, isAlternatorExpr } from "../typecheck/bridge/readLuauAst";
import { AstExprFunction, AstExprGlobal, AstExprLocal, AstStatAssign, AstStatCompoundAssign, AstStatExpr, AstStatFunction, visitAst, type AstExpr, type AstNode, type AstVisitor } from "../typecheck/luau/Ast";
import { armFlowOf } from "../typecheck/luau/DataFlowGraph";
import type { Location, Position } from "../typecheck/luau/Location";
import { namesWrittenLater } from "./functionWrites";
import type { NameRange } from "./luauNames";
import { lastFrom, type Offsets } from "./luauLintSupport";

export interface ShownRange extends NameRange {
  alternators: readonly NameRange[];
  ownUses: ReadonlySet<number>;
  assigned: readonly string[];
}

export function ownNamesIn(expr: AstExpr): Pick<ShownParts, "ownUses" | "assigned"> {
  const own: Position[] = [];
  const around: { name: string; at: Position }[] = [];
  const assigned = new Set<string>();
  const isOwn = ({ local }: AstExprLocal) => expr.location.contains(local.location.begin);
  const assign = (target: AstExpr) => {
    if (target instanceof AstExprGlobal) assigned.add(target.name);
    else if (target instanceof AstExprLocal && !isOwn(target)) assigned.add(target.local.name);
  };
  const visitor: AstVisitor = {
    visit(node: AstNode) {
      if (node instanceof AstExprLocal && isOwn(node)) own.push(node.location.begin);
      else if (node instanceof AstExprLocal) around.push({ name: node.local.name, at: node.location.begin });
      else if (node instanceof AstExprGlobal) around.push({ name: node.name, at: node.location.begin });
      else if (node instanceof AstStatAssign) node.vars.forEach(assign);
      else if (node instanceof AstStatCompoundAssign) assign(node.variable);
      else if (node instanceof AstStatFunction) assign(node.name);
      else if (isAlternatorExpr(node)) {
        const { condition, arms = [] } = armsBeside(node) ?? {};
        if (condition) visitAst(condition.expr, visitor);
        for (const { block } of arms) visitAst(block, visitor);
      }
      return true;
    },
  };
  visitAst(expr, visitor);
  const ofAssigned = around.filter(({ name }) => assigned.has(name)).map(({ at }) => at);
  return { ownUses: [...own, ...ofAssigned], assigned: [...assigned] };
}

export function alternatorsInCode(root: AstNode, offsets: Offsets): ShownRange[] {
  const found: ShownRange[] = [];
  const add = (expr: AstExpr) => found.push(shownRange(expr, { alternators: [expr.location], ...ownNamesIn(expr) }, offsets));
  const visitor: AstVisitor = {
    visit(node: AstNode) {
      if (node instanceof AstStatExpr && isAlternatorExpr(node.expr) && armFlowOf(node)) {
        const { condition, arms = [] } = armsBeside(node.expr) ?? {};
        if (condition) add(condition.expr);
        for (const { block } of arms) visitAst(block, visitor);
        return false;
      }
      if (!isAlternatorExpr(node)) return true;
      add(node);
      return false;
    },
  };
  visitAst(root, visitor);
  return found;
}

export function readShownParts(expr: AstExpr, readWithArms: () => AstExpr): ShownParts | undefined {
  const alternators: Location[] = [];
  let holdsFunction = false;
  visitAst(expr, {
    visit(node) {
      if (isAlternatorExpr(node)) alternators.push(node.location);
      holdsFunction ||= node instanceof AstExprFunction;
      return true;
    },
  });
  if (alternators.length === 0 && !holdsFunction) return undefined;
  const whole = alternators.length > 0 ? readWithArms() : expr;
  return { alternators, ...ownNamesIn(whole), writtenLater: namesWrittenLater(whole) };
}

export function shownRange(expr: AstExpr, parts: Omit<ShownParts, "writtenLater"> | undefined, offsets: Offsets): ShownRange {
  return {
    ...offsets.range(expr.location),
    alternators: parts?.alternators.map((location) => offsets.range(location)) ?? [],
    ownUses: new Set(parts?.ownUses.map((position) => offsets.of(position))),
    assigned: parts?.assigned ?? [],
  };
}

export function isReadWithShown(sorted: readonly ShownRange[], expr: AstExpr, offsets: Offsets): boolean {
  const { from, to } = offsets.range(expr.location);
  const around = lastFrom(sorted, from);
  if (!around || to > around.to) return false;
  if (!around.alternators.some((alternator) => alternator.from <= from && to <= alternator.to)) return true;
  return globalsIn(expr).some(({ location }) => around.ownUses.has(offsets.of(location.begin)));
}
