import { AstExprGlobal, AstExprSparkdownNew, AstExprSparkdownPicture, AstStatExpr, AstTypeReference, visitAst, type AstNode } from "../luau/Ast";
import { armFlowOf } from "../luau/DataFlowGraph";
import { inferredKindsIn, kindsNamedIn } from "./inferredKinds";
import type { LuauUnit } from "./LuauDocumentChecker";

const storyExpressions = ({ story }: LuauUnit): AstNode[] => [...(story?.statements.values() ?? [])].flat().flatMap((statement) => ("expr" in statement ? [statement.expr] : "unfinished" in statement ? [statement.unfinished] : []));

export interface ShapeQuestion {
  isForView: boolean;
  name: string;
  args: readonly unknown[];
}

export interface ShapeRead extends ShapeQuestion {
  same(before: unknown, now: unknown): boolean;
  answer: unknown;
}

export type KeptShapes = Map<string, { shape: string | undefined; reads: readonly ShapeRead[] }>;

export interface DefinitionShapes {
  isType(name: string): boolean;
  shapeOf(type: string, kept: KeptShapes): string | undefined;
}

interface NamesRead {
  globals: readonly AstExprGlobal[];
  pictureKinds: readonly AstExprGlobal[];
  types: ReadonlySet<string>;
}

const namesRead = new WeakMap<AstNode, NamesRead>();

function namesIn(root: AstNode): NamesRead {
  let found = namesRead.get(root);
  if (!found) {
    const globals: AstExprGlobal[] = [];
    const pictureKinds: AstExprGlobal[] = [];
    const types = new Set<string>();
    const visitor = {
      visit(node: AstNode) {
        if (node instanceof AstExprSparkdownPicture) {
          pictureKinds.push(...globalsIn(node.base));
          return false;
        }
        if (node instanceof AstExprGlobal) globals.push(node);
        if (node instanceof AstTypeReference && !node.prefix) types.add(node.name);
        if (node instanceof AstExprSparkdownNew && node.definition) visitAst(node.definition, visitor);
        if (node instanceof AstStatExpr) for (const block of armFlowOf(node)?.blocks ?? []) visitAst(block, visitor);
        return true;
      },
    };
    visitAst(root, visitor);
    namesRead.set(root, (found = { globals, pictureKinds, types }));
  }
  return found;
}

export const globalsIn = (root: AstNode): readonly AstExprGlobal[] => namesIn(root).globals;

export const pictureKindsIn = (root: AstNode): readonly AstExprGlobal[] => namesIn(root).pictureKinds;

export const typeNamesIn = (root: AstNode): ReadonlySet<string> => namesIn(root).types;

export function readDefinitionShapes(units: Iterable<LuauUnit>, shapes: DefinitionShapes, kept: KeptShapes = new Map()): Map<string, string> {
  const read = new Map<string, string>();
  const asked = new Set<string>();
  const add = (name: string) => {
    if (asked.has(name)) return;
    asked.add(name);
    const shape = shapes.isType(name) ? shapes.shapeOf(name, kept) : undefined;
    if (shape === undefined) return;
    read.set(name, shape);
    inferredKindsIn(shape).flatMap(kindsNamedIn).forEach(add);
  };
  for (const unit of units) {
    for (const root of [unit.root, ...storyExpressions(unit)]) {
      for (const { name } of [...globalsIn(root), ...pictureKindsIn(root)]) add(name);
      typeNamesIn(root).forEach(add);
    }
  }
  for (const name of kept.keys()) if (!asked.has(name)) kept.delete(name);
  return new Map([...read].sort(([a], [b]) => (a < b ? -1 : 1)));
}
