import { globalsIn } from "../typecheck/bridge/definitionShapes";
import type { ShownParts } from "../typecheck/bridge/luauDocumentCache";
import { armsBeside, isAlternatorExpr } from "../typecheck/bridge/readLuauAst";
import { AstExprFunction, AstExprGlobal, AstExprLocal, AstStatAssign, AstStatCompoundAssign, AstStatFunction, visitAst, type AstExpr, type AstNode, type AstVisitor } from "../typecheck/luau/Ast";
import type { Location, Position } from "../typecheck/luau/Location";
import type { NameRange } from "./luauNames";
import { lastFrom, type Offsets } from "./luauLintSupport";

export interface ShownRange extends NameRange {
  alternators: readonly NameRange[];
  ownUses: ReadonlySet<number>;
  assigned: readonly string[];
}

function ownNamesIn(expr: AstExpr): Pick<ShownParts, "ownUses" | "assigned"> {
  const locals: Position[] = [];
  const globals: AstExprGlobal[] = [];
  const assigned = new Set<string>();
  const assign = (target: AstExpr) => {
    if (target instanceof AstExprGlobal) assigned.add(target.name);
  };
  const visitor: AstVisitor = {
    visit(node: AstNode) {
      if (node instanceof AstExprLocal) locals.push(node.location.begin);
      else if (node instanceof AstExprGlobal) globals.push(node);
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
  const ofAssigned = globals.filter(({ name }) => assigned.has(name)).map(({ location }) => location.begin);
  return { ownUses: [...locals, ...ofAssigned], assigned: [...assigned] };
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
  return { alternators, ...ownNamesIn(alternators.length > 0 ? readWithArms() : expr) };
}

export function shownRange(expr: AstExpr, parts: ShownParts | undefined, offsets: Offsets): ShownRange {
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
