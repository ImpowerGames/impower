import type { Tree } from "@lezer/common";
import type { StoryRead } from "../../analysis-backend/contract";
import { globalsIn } from "../typecheck/bridge/definitionShapes";
import { readDocumentUnits, STORY_LINES, type DefinitionReads, type LuauUnit, type UnitStoryReads } from "../typecheck/bridge/LuauDocumentChecker";
import { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import type { LuauAstUnit, LuauAstUnits } from "../typecheck/bridge/readLuauAst";
import {
  AstExprIndexExpr,
  AstExprIndexName,
  AstStatBlock,
  AstStatExpr,
  AstStatFor,
  AstStatForIn,
  AstStatIf,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatRepeat,
  AstStatWhile,
  visitAst,
  type AstExpr,
  type AstLocal,
  type AstStat,
} from "../typecheck/luau/Ast";
import { getDocumentLintFacts, type OutsideReading } from "./luauLintFacts";
import { Offsets } from "./luauLintSupport";

interface PlacedRead {
  expr: AstExpr;
  block: AstStatBlock;
  at: number;
  locals: ReadonlyMap<string, AstLocal>;
}

const placedReads = new WeakMap<Tree, ReadonlyMap<LuauAstUnit, readonly PlacedRead[]>>();

function readsMember(expr: AstExpr): boolean {
  let found = false;
  visitAst(expr, {
    visit(node) {
      found ||= node instanceof AstExprIndexName || node instanceof AstExprIndexExpr;
      return !found;
    },
  });
  return found;
}

function blockAt(stat: AstStat, offset: number, offsets: Offsets): AstStatBlock | undefined {
  if (stat instanceof AstStatBlock) return stat;
  if (stat instanceof AstStatWhile || stat instanceof AstStatRepeat || stat instanceof AstStatFor || stat instanceof AstStatForIn) return stat.body;
  if (!(stat instanceof AstStatIf)) return undefined;
  if (!stat.elsebody || !stat.elseLocation || offset < offsets.of(stat.elseLocation.begin)) return stat.thenbody;
  return blockAt(stat.elsebody, offset, offsets);
}

function placeIn(unit: LuauAstUnit, expr: AstExpr, offset: number, offsets: Offsets): PlacedRead | undefined {
  const [flow] = unit.root.body;
  if (!(flow instanceof AstStatLocalFunction)) return undefined;
  const locals = new Map<string, AstLocal>();
  const declare = (names: readonly AstLocal[]) => names.forEach((local) => locals.set(local.name, local));
  declare(flow.func.args);
  let block = flow.func.body;
  for (let at = 0; ; at++) {
    const stat = block.body[at];
    const range = stat && offsets.range(stat.location);
    if (!range || range.from > offset) return { expr, block, at, locals };
    if (offset < range.to) {
      const inner = blockAt(stat, offset, offsets);
      if (!inner) return undefined;
      if (stat instanceof AstStatFor) declare([stat.variable]);
      else if (stat instanceof AstStatForIn) declare(stat.vars);
      block = inner;
      at = -1;
    } else if (stat instanceof AstStatLocal) declare(stat.vars);
    else if (stat instanceof AstStatLocalFunction) declare([stat.name]);
  }
}

function placeReads({ flows, flowRanges }: LuauAstUnits, outside: readonly OutsideReading[], starts: number[]): Map<LuauAstUnit, PlacedRead[]> {
  const placed = new Map<LuauAstUnit, PlacedRead[]>();
  const offsets = new Offsets(starts, undefined);
  const flowsByStart = new Map(flows.map((flow) => [flow.header?.from, flow]));
  let begun = 0;
  for (const { expr, statements, method } of outside) {
    if (statements || method || !readsMember(expr)) continue;
    const from = offsets.of(expr.location.begin);
    while (begun < flowRanges.length && flowRanges[begun]!.from <= from) begun++;
    let around = begun - 1;
    while (around >= 0 && flowRanges[around]!.to <= from) around--;
    const flow = flowsByStart.get(flowRanges[around]?.from);
    const read = flow && placeIn(flow, expr, from, new Offsets(starts, flow.lines));
    if (!read || !globalsIn(expr).some(({ name }) => read.locals.has(name))) continue;
    const reads = placed.get(flow);
    if (reads) reads.push(read);
    else placed.set(flow, [read]);
  }
  return placed;
}

function storyReadsOf(reads: readonly PlacedRead[], text: string, offsets: Offsets): UnitStoryReads {
  const blocks = new Map<AstStatBlock, StoryRead[]>();
  const lines: number[] = [];
  const key: string[] = [];
  for (const { expr, block, at, locals } of reads) {
    const { begin, end } = expr.location;
    const { from, to } = offsets.range(expr.location);
    const read = { expr, at, locals, firstLine: begin.line - STORY_LINES - lines.length };
    const others = blocks.get(block);
    if (others) others.push(read);
    else blocks.set(block, [read]);
    for (let line = begin.line; line <= end.line; line++) lines.push(line);
    key.push(`story ${block.location.begin} ${at} ${begin.column} ${text.slice(from, to)}`);
  }
  return { reads: blocks, lines, key: key.join("\n") };
}

export function readDefinitionReads(
  tree: Tree,
  text: string,
  luauFile: boolean,
  isType: (name: string) => boolean,
  cache: LuauDocumentCache = new LuauDocumentCache(),
): DefinitionReads {
  const { starts } = cache.lineIndex(text);
  const read = readDocumentUnits(tree, text, luauFile, cache);
  const facts = getDocumentLintFacts(tree, text, starts, read, cache);
  const offsets = new Offsets(starts, undefined);
  let placed = placedReads.get(tree);
  if (!placed) placedReads.set(tree, (placed = placeReads(read, facts.outside, starts)));
  const story = new Map<AstStatBlock, UnitStoryReads>();
  const inFlows = new Set<AstExpr>();
  for (const [{ root }, reads] of placed) {
    if (!globalsIn(root).some(({ name }) => isType(name))) continue;
    story.set(root, storyReadsOf(reads, text, offsets));
    for (const { expr } of reads) inFlows.add(expr);
  }
  const units = facts.outside.flatMap(({ expr }): LuauUnit[] => {
    if (inFlows.has(expr)) return [];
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
  return { units, story };
}
