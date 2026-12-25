import type { Tree } from "@lezer/common";
import { getDocumentLintFacts } from "../../lint/luauLintFacts";
import { Offsets } from "../../lint/luauLintSupport";
import { AstExprGlobal, AstStatBlock, AstStatExpr, visitAst, type AstNode } from "../luau/Ast";
import { readDocumentUnits, type LuauUnit } from "./LuauDocumentChecker";
import { LuauDocumentCache } from "./luauDocumentCache";

export interface DefinitionShapes {
  isType(name: string): boolean;
  shapeOf(type: string): string | undefined;
}

const globalsRead = new WeakMap<AstNode, AstExprGlobal[]>();

function globalsIn(root: AstNode): readonly AstExprGlobal[] {
  let found = globalsRead.get(root);
  if (!found) {
    const globals: AstExprGlobal[] = [];
    visitAst(root, {
      visit(node) {
        if (node instanceof AstExprGlobal) globals.push(node);
        return true;
      },
    });
    globalsRead.set(root, (found = globals));
  }
  return found;
}

export function readDefinitionShapes(units: Iterable<LuauUnit>, shapes: DefinitionShapes): Map<string, string> {
  const read = new Map<string, string>();
  for (const { root } of units) {
    for (const { name } of globalsIn(root)) {
      if (read.has(name) || !shapes.isType(name)) continue;
      const shape = shapes.shapeOf(name);
      if (shape !== undefined) read.set(name, shape);
    }
  }
  return new Map([...read].sort(([a], [b]) => (a < b ? -1 : 1)));
}

export function definitionReadUnits(
  tree: Tree,
  text: string,
  luauFile: boolean,
  isType: (name: string) => boolean,
  cache: LuauDocumentCache = new LuauDocumentCache(),
): LuauUnit[] {
  const { starts } = cache.lineIndex(text);
  const facts = getDocumentLintFacts(tree, text, starts, readDocumentUnits(tree, text, luauFile, cache), cache);
  const offsets = new Offsets(starts, undefined);
  return facts.outside.flatMap(({ expr }): LuauUnit[] => {
    const types = globalsIn(expr).filter(({ name }) => isType(name));
    if (types.length === 0) return [];
    if (types.some(({ location }) => facts.uncertainGlobalUses.has(offsets.of(location.begin)))) return [];
    const { begin, end } = expr.location;
    const { from, to } = offsets.range(expr.location);
    return [
      {
        kind: "definitionRead",
        root: new AstStatBlock(expr.location, [new AstStatExpr(expr.location, expr)]),
        errors: [],
        hotcomments: [],
        lines: Array.from({ length: end.line - begin.line + 1 }, (_, line) => begin.line + line),
        firstLine: begin.line,
        key: `${begin.column}\u0000${text.slice(from, to)}`,
        tokenRanges: [],
      },
    ];
  });
}
