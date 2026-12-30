import type { Tree } from "@lezer/common";
import { globalsIn, pictureKindsIn } from "../typecheck/bridge/definitionShapes";
import { readDocumentUnits, type DefinitionReads, type LuauUnit, type UnitStory } from "../typecheck/bridge/LuauDocumentChecker";
import { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import type { LuauAstUnit } from "../typecheck/bridge/readLuauAst";
import { AstStatExpr, type AstExpr, type AstNode, type AstStat } from "../typecheck/luau/Ast";
import type { UnreadLinesReader } from "./unreadLines";
import { getDocumentLintFacts } from "./luauLintFacts";
import { Offsets } from "./luauLintSupport";
import { statementsUnit } from "./statementsUnit";
import { isWithin, placeStory, unitStory, type PlacedStatement } from "./storyStatements";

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
  const readsType = (node: AstNode) => [...globalsIn(node), ...pictureKindsIn(node)].some(({ name }) => isType(name));
  for (const [{ root }, statements] of placed) {
    const shown = statements.filter((statement) => "expr" in statement && statement.displayed);
    const readsAll = readsType(root) || shown.some((statement) => "expr" in statement && readsType(statement.expr));
    const read = readsAll ? statements : statements.filter((statement) => "unfinished" in statement || shown.includes(statement));
    if (read.length === 0) continue;
    story.set(root.body.at(-1)!, unitStory(read, text, offsets));
    for (const statement of read) if ("expr" in statement) inFlows.add(statement.expr);
  }
  const shownInFlows = facts.displayed.filter(({ expr }) => inFlows.has(expr));
  const isOnErrorLine = (at: number) => facts.errorLines.some(({ from, to }) => from <= at && at < to);
  const readsCertainType = (node: AstNode, within: Offsets) => {
    const types = globalsIn(node).filter(({ name }) => isType(name));
    const pictures = pictureKindsIn(node);
    if (types.length === 0 && pictures.length === 0) return false;
    return (
      !types.some(({ location }) => facts.uncertainGlobalUses.has(within.of(location.begin))) &&
      !pictures.some(({ location }) => isOnErrorLine(within.of(location.begin)))
    );
  };
  const isInFlow = (at: number) => read.flowRanges.some(({ from, to }) => from <= at && at < to);
  const inArms = facts.arms.flatMap(({ block, lines }): LuauUnit[] => {
    const within = new Offsets(starts, lines);
    const { from, to } = within.range(block.location);
    if (isInFlow(from) || !readsCertainType(block, within)) return [];
    return [statementsUnit("definitionRead", block.body, [`${block.location.begin.column}`, text.slice(from, to)], lines[0])];
  });
  const alone = facts.outside.flatMap(({ expr, ignored }): LuauUnit[] => {
    if (ignored || inFlows.has(expr) || !readsCertainType(expr, offsets)) return [];
    const { from, to } = offsets.range(expr.location);
    if (isWithin(shownInFlows, { from, to })) return [];
    return [statementsUnit("definitionRead", [new AstStatExpr(expr.location, expr)], [`${expr.location.begin.column}`, text.slice(from, to)])];
  });
  return { units: [...inArms, ...alone], story };
}
