import type { Tree } from "@lezer/common";
import { globalsIn, pictureKindsIn } from "../typecheck/bridge/definitionShapes";
import { isLuauFile, readDocumentUnits, runFileUnit, type DefinitionReads, type LuauUnit, type UnitStory } from "../typecheck/bridge/LuauDocumentChecker";
import { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import { AstStatExpr, type AstExpr, type AstNode, type AstStatBlock } from "../typecheck/luau/Ast";
import type { UnreadLinesReader } from "./unreadLines";
import { getDocumentLintFacts } from "./luauLintFacts";
import { Offsets } from "./luauLintSupport";
import { statementsUnit } from "./statementsUnit";
import { isReadWithShown } from "./shownAlternators";
import { forgottenByFunctions, inPlaceOrder } from "./functionWrites";
import { placeStory, unitStory, type PlacedStory } from "./storyStatements";

const placedStory = new WeakMap<Tree, PlacedStory>();

export function readDefinitionReads(
  tree: Tree,
  text: string,
  uri: string,
  isType: (name: string) => boolean,
  unreadLines: UnreadLinesReader,
  cache: LuauDocumentCache = new LuauDocumentCache(),
): DefinitionReads {
  const { starts } = cache.lineIndex(text);
  const read = readDocumentUnits(tree, text, isLuauFile(uri), cache);
  const facts = getDocumentLintFacts(tree, text, starts, read, cache, unreadLines);
  const offsets = new Offsets(starts, undefined);
  let placement = placedStory.get(tree);
  if (!placement) placedStory.set(tree, (placement = placeStory(read, facts, starts)));
  const { placed, inCode } = placement;
  const story = new Map<AstStatBlock, UnitStory>();
  const inFlows = new Set<AstExpr>();
  for (const [{ root }, statements] of placed) {
    if (statements.length === 0) continue;
    story.set(root, unitStory(statements, text, offsets));
    for (const statement of statements) if ("expr" in statement) inFlows.add(statement.expr);
  }
  const run = runFileUnit(uri, text, tree, cache);
  const forgottenInRun = run ? forgottenByFunctions(run.root, new Offsets(starts, run.lines)).sort(inPlaceOrder) : [];
  if (run && forgottenInRun.length > 0) story.set(run.root, unitStory(forgottenInRun, text, offsets));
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
    if (isReadWithShown(shownInFlows, expr, offsets) || isReadWithShown(inCode, expr, offsets)) return [];
    const { from, to } = offsets.range(expr.location);
    return [statementsUnit("definitionRead", [new AstStatExpr(expr.location, expr)], [`${expr.location.begin.column}`, text.slice(from, to)])];
  });
  return { units: [...inArms, ...alone], story };
}
