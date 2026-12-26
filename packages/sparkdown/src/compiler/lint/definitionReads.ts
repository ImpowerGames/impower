import type { Tree } from "@lezer/common";
import { globalsIn } from "../typecheck/bridge/definitionShapes";
import { readDocumentUnits, type DefinitionReads, type LuauUnit, type UnitStory } from "../typecheck/bridge/LuauDocumentChecker";
import { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import type { LuauAstUnit } from "../typecheck/bridge/readLuauAst";
import { AstStatBlock, AstStatExpr, type AstExpr, type AstStat } from "../typecheck/luau/Ast";
import type { UnreadLinesReader } from "./unreadLines";
import { getDocumentLintFacts } from "./luauLintFacts";
import { Offsets } from "./luauLintSupport";
import { placeStory, unitStory, type PlacedStatement } from "./storyStatements";

const placedStory = new WeakMap<Tree, ReadonlyMap<LuauAstUnit, readonly PlacedStatement[]>>();

export function readDefinitionReads(
  tree: Tree,
  text: string,
  luauFile: boolean,
  isType: (name: string) => boolean,
  unreadLines: UnreadLinesReader,
  cache: LuauDocumentCache = new LuauDocumentCache(),
): DefinitionReads {
  const { starts } = cache.lineIndex(text);
  const read = readDocumentUnits(tree, text, luauFile, cache);
  const facts = getDocumentLintFacts(tree, text, starts, read, cache, unreadLines);
  const offsets = new Offsets(starts, undefined);
  let placed = placedStory.get(tree);
  if (!placed) placedStory.set(tree, (placed = placeStory(read, facts, starts)));
  const story = new Map<AstStat, UnitStory>();
  const inFlows = new Set<AstExpr>();
  for (const [{ root }, statements] of placed) {
    if (!globalsIn(root).some(({ name }) => isType(name))) continue;
    story.set(root.body.at(-1)!, unitStory(statements, text, offsets));
    for (const statement of statements) if ("expr" in statement) inFlows.add(statement.expr);
  }
  const units = facts.outside.flatMap(({ expr, ignored }): LuauUnit[] => {
    if (ignored || inFlows.has(expr)) return [];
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
  return { units, story };
}
