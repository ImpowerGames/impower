import type { Tree } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { AnalysisCursor, AnalysisPosition } from "../../../analysis-backend/contract";
import { blockCommentOpener } from "../../syntax/codeComments";
import { isTopLevelNode } from "../../syntax/cstTraversal";
import type { Position } from "../luau/Location";
import type { LuauUnit } from "./LuauDocumentChecker";
import { trimmedRange, type LineIndex } from "./luauLexUtils";
import { DOUBLE_QUOTED_INTERPOLATION } from "./luauReadTypes";
import { isSparkdownExpression, storyTextCodePath } from "./LuauUnitNodes";
import { COMMENT_NODE } from "./readLuauUnits";
import { storyPlace } from "./storyPlace";

const STORY_BLOCK_CONTENT = /^LuauSparkdown(?:(?:If|Elseif|Else|Do|Choose)Block|(?:For|While|Repeat)Loop|ChooseThenClause)_content$/;

export interface CompletionPlace {
  unit: LuauUnit;
  cursor: AnalysisCursor;
}

interface TokensAround {
  unit: LuauUnit;
  before?: { from: number; to: number; end: Position };
  after?: { from: number; begin: Position };
}

function isInComment(node: SyntaxNodeLike, text: string, offset: number): boolean {
  for (let at: SyntaxNodeLike | null = node; at; at = at.parent) {
    if (!COMMENT_NODE.test(at.name)) continue;
    const [from, to] = trimmedRange(text, at.from, at.to);
    if (offset <= from) return false;
    const comment = text.slice(from, to);
    const block = blockCommentOpener(comment);
    if (!block) return !text.slice(from, offset).includes("\n");
    return offset < to || !comment.slice(block.to).endsWith(block.closer);
  }
  return false;
}

function isInUnreadExpression(node: SyntaxNodeLike, text: string, offset: number): boolean {
  const inStoryTextCode = storyTextCodePath();
  for (let at: SyntaxNodeLike | null = node; at; at = at.parent) {
    if (inStoryTextCode(at)) continue;
    const isDefinitionOfKind = at.name === "LuauNewExpression" && text.slice(at.from, offset).includes(".");
    if (!isDefinitionOfKind && at.name !== "LuauDefine" && at.name !== DOUBLE_QUOTED_INTERPOLATION && !isSparkdownExpression(at)) continue;
    const [from, to] = trimmedRange(text, at.from, at.to);
    if (from < offset && offset <= to) return true;
  }
  return false;
}

function tokensAround(unit: LuauUnit, index: LineIndex, offset: number): TokensAround {
  const around: TokensAround = { unit };
  const offsetOf = ({ line, column }: Position) => index.starts[unit.lines[line]!]! + column;
  for (const { begin, end } of [...unit.tokenRanges, ...unit.markRanges]) {
    const from = offsetOf(begin);
    if (from < offset) {
      if (!around.before || from > around.before.from) around.before = { from, to: offsetOf(end), end };
    } else if (!around.after || from < around.after.from) {
      around.after = { from, begin };
    }
  }
  return around;
}

export function storyLevelPath(node: SyntaxNodeLike): SyntaxNodeLike[] {
  const path = [node];
  for (let at = node; !isTopLevelNode(at) && at.parent && !STORY_BLOCK_CONTENT.test(at.parent.name); at = at.parent) path.push(at.parent);
  return path;
}

const storyLevelNode = (node: SyntaxNodeLike): SyntaxNodeLike => storyLevelPath(node).at(-1)!;

function positionIn(unit: LuauUnit, index: LineIndex, line: number, column: number): AnalysisPosition {
  let before = -1;
  while (before + 1 < unit.lines.length && unit.lines[before + 1]! <= line) before++;
  if (before < 0) return { line: 0, column: 0 };
  const listed = unit.lines[before]!;
  return { line: before, column: listed === line ? column : index.lineEnd(listed) - index.starts[listed]! + 1 };
}

function latest(places: TokensAround[]): TokensAround | undefined {
  return places.reduce<TokensAround | undefined>(
    (found, place) => (place.before && (!found?.before || place.before.from > found.before.from) ? place : found),
    undefined,
  );
}

function isReadAt(node: SyntaxNodeLike, text: string, offset: number): boolean {
  return !isInComment(node, text, offset) && !isInUnreadExpression(node, text, offset);
}

export function completionPlace(
  text: string,
  tree: Tree,
  index: LineIndex,
  units: readonly LuauUnit[],
  { line, character }: { line: number; character: number },
): CompletionPlace | undefined {
  const start = index.starts[line];
  if (start === undefined) return undefined;
  const column = Math.min(character, index.lineEnd(line) - start);
  const offset = start + column;
  const node: SyntaxNodeLike = tree.resolveInner(offset, -1);
  if (!isReadAt(node, text, offset)) return undefined;
  const story = storyPlace(units, { line, character: column }, true);
  if (story) return { unit: story.unit, cursor: { ...story.position, tokenBefore: story.position } };
  const places = units.filter(({ kind }) => kind !== "definition" && kind !== "definitionFunction").map((unit) => tokensAround(unit, index, offset));
  const place = places.find(({ unit }) => unit.kind === "file") ?? latest(places);
  if (!place) return undefined;
  const { unit, before, after } = place;
  if (unit.kind !== "file" && before) {
    const enclosing = storyLevelNode(node);
    const isWithin = enclosing.name.startsWith("Luau") && enclosing.from <= before.from;
    if (!isWithin && !/^[ \t]*$/.test(text.slice(before.to, offset))) return undefined;
  }
  const position = positionIn(unit, index, line, column);
  const at = ({ line, column }: Position): AnalysisPosition => ({ line, column });
  return {
    unit,
    cursor: {
      ...position,
      tokenBefore: before && before.to < offset ? at(before.end) : position,
      ...(after ? { tokenAfter: at(after.begin) } : {}),
    },
  };
}
