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
  const isInFlow = (at: number) => read.flowRanges.some(({ from, to }) => from <= at && at < to);
  const reads = [
    ...facts.arms.map(({ block, lines }) => ({ root: block, lines, firstLine: 0, offsets: new Offsets(starts, lines) })).filter(({ root, offsets }) => !isInFlow(offsets.of(root.location.begin))),
    ...facts.outside
      .filter(({ expr, ignored }) => !ignored && !inFlows.has(expr))
      .map(({ expr }) => {
        const { begin, end } = expr.location;
        const lines = Array.from({ length: end.line - begin.line + 1 }, (_, line) => begin.line + line);
        return { root: new AstStatBlock(expr.location, [new AstStatExpr(expr.location, expr)]), lines, firstLine: begin.line, offsets };
      }),
  ];
  const units = reads.flatMap(({ root, lines, firstLine, offsets }): LuauUnit[] => {
    const types = globalsIn(root).filter(({ name }) => isType(name));
    if (types.length === 0) return [];
    if (types.some(({ location }) => facts.uncertainGlobalUses.has(offsets.of(location.begin)))) return [];
    const { from, to } = offsets.range(root.location);
    return [
      {
        kind: "definitionRead",
        root,
        errors: [],
        hotcomments: [],
        lines,
        firstLine,
        key: `${root.location.begin.column}\u0000${text.slice(from, to)}`,
        tokenRanges: [],
        markRanges: [],
      },
    ];
  });
  return { units, story };
}
