import type { Tree } from "@lezer/common";
import { globalsIn } from "../typecheck/bridge/definitionShapes";
import { readDocumentUnits, type LuauUnit } from "../typecheck/bridge/LuauDocumentChecker";
import { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import { AstStatBlock, AstStatExpr } from "../typecheck/luau/Ast";
import { getDocumentLintFacts } from "./luauLintFacts";
import { Offsets } from "./luauLintSupport";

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
        markRanges: [],
      },
    ];
  });
}
