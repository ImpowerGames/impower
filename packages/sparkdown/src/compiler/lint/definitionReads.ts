import type { Tree } from "@lezer/common";
import { globalsIn } from "../typecheck/bridge/definitionShapes";
import { readDocumentUnits, type DefinitionReads, type LuauUnit, type UnitStory } from "../typecheck/bridge/LuauDocumentChecker";
import { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import type { LuauAstUnit } from "../typecheck/bridge/readLuauAst";
import { AstStatExpr, type AstExpr, type AstNode, type AstStat } from "../typecheck/luau/Ast";
import type { FieldKeysReader } from "./fieldKeyReads";
import { getDocumentLintFacts } from "./luauLintFacts";
import { Offsets } from "./luauLintSupport";
import { statementsUnit } from "./statementsUnit";
import { placeStory, unitStory, type PlacedStatement } from "./storyStatements";

const placedStory = new WeakMap<Tree, ReadonlyMap<LuauAstUnit, readonly PlacedStatement[]>>();

export function readDefinitionReads(
  tree: Tree,
  text: string,
  luauFile: boolean,
  isType: (name: string) => boolean,
  fieldKeys: FieldKeysReader,
  cache: LuauDocumentCache = new LuauDocumentCache(),
): DefinitionReads {
  const { starts } = cache.lineIndex(text);
  const read = readDocumentUnits(tree, text, luauFile, cache);
  const facts = getDocumentLintFacts(tree, text, starts, read, cache, fieldKeys);
  const offsets = new Offsets(starts, undefined);
  let placed = placedStory.get(tree);
  if (!placed) placedStory.set(tree, (placed = placeStory(read, facts, starts)));
  const story = new Map<AstStat, UnitStory>();
  const inFlows = new Set<AstExpr>();
  const readsType = (node: AstNode) => globalsIn(node).some(({ name }) => isType(name));
  for (const [{ root }, statements] of placed) {
    const shown = statements.filter((statement) => "expr" in statement && statement.displayed);
    const read = readsType(root) || shown.some((statement) => "expr" in statement && readsType(statement.expr)) ? statements : shown;
    if (read.length === 0) continue;
    story.set(root.body.at(-1)!, unitStory(read, text, offsets));
    for (const statement of read) if ("expr" in statement) inFlows.add(statement.expr);
  }
  const shownRanges = facts.displayed.flatMap((expr) => (inFlows.has(expr) ? [offsets.range(expr.location)] : []));
  const units = facts.outside.flatMap(({ expr }): LuauUnit[] => {
    if (inFlows.has(expr)) return [];
    const types = globalsIn(expr).filter(({ name }) => isType(name));
    if (types.length === 0) return [];
    if (types.some(({ location }) => facts.uncertainGlobalUses.has(offsets.of(location.begin)))) return [];
    const { from, to } = offsets.range(expr.location);
    if (shownRanges.some((shown) => shown.from <= from && to <= shown.to)) return [];
    return [statementsUnit("definitionRead", [new AstStatExpr(expr.location, expr)], [`${expr.location.begin.column}`, text.slice(from, to)])];
  });
  return { units, story };
}
