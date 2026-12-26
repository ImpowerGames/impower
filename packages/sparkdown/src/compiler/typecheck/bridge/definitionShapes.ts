import { AstExprGlobal, AstExprSparkdownNew, AstStatExpr, visitAst, type AstNode } from "../luau/Ast";
import { armFlowOf } from "../luau/DataFlowGraph";
import type { LuauUnit } from "./LuauDocumentChecker";

const storyExpressions = ({ story }: LuauUnit): AstNode[] => [...(story?.statements.values() ?? [])].flat().flatMap((statement) => ("expr" in statement ? [statement.expr] : []));

export interface DefinitionShapes {
  isType(name: string): boolean;
  shapeOf(type: string): string | undefined;
}

const globalsRead = new WeakMap<AstNode, AstExprGlobal[]>();

export function globalsIn(root: AstNode): readonly AstExprGlobal[] {
  let found = globalsRead.get(root);
  if (!found) {
    const globals: AstExprGlobal[] = [];
    const visitor = {
      visit(node: AstNode) {
        if (node instanceof AstExprGlobal) globals.push(node);
        if (node instanceof AstExprSparkdownNew && node.definition) visitAst(node.definition, visitor);
        if (node instanceof AstStatExpr) for (const block of armFlowOf(node)?.blocks ?? []) visitAst(block, visitor);
        return true;
      },
    };
    visitAst(root, visitor);
    globalsRead.set(root, (found = globals));
  }
  return found;
}

export function readDefinitionShapes(units: Iterable<LuauUnit>, shapes: DefinitionShapes): Map<string, string> {
  const read = new Map<string, string>();
  for (const unit of units) {
    for (const { name } of [unit.root, ...storyExpressions(unit)].flatMap(globalsIn)) {
      if (read.has(name) || !shapes.isType(name)) continue;
      const shape = shapes.shapeOf(name);
      if (shape !== undefined) read.set(name, shape);
    }
  }
  return new Map([...read].sort(([a], [b]) => (a < b ? -1 : 1)));
}
