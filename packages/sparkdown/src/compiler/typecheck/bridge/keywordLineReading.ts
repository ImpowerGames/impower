import type { SyntaxNode } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { findChildByName, findFrom, treeOf } from "../../syntax/cstTraversal";
import { nodeNameSet } from "../../syntax/ruleNames";
import { FIRST_KEYWORD, startsStoryComment } from "../../syntax/storyBlocks";
import type { SparkdownNodeName } from "../../types/documentTypes";
import { luauPositionOffset, readLuauExpressionAfter } from "./readLuauAst";

type ReadText = (from: number, to: number) => string;
type NoteRead = (from: number, to: number) => void;

export interface KeywordLine {
  keyword: string;
  part?: string;
  from: number;
  to: number;
  rest: { from: number; to: number; text: string };
  is: "text" | "prose" | "comment" | "block" | "elseif";
  opens: boolean;
  misreads?: "the scene" | "lines outside it";
}

interface Header {
  part?: string;
  to: number;
  complete: boolean;
  touches?: boolean;
}

const BLOCK_OPENER_NAMES: SparkdownNodeName[] = [
  "LuauSparkdownIfBlock",
  "LuauSparkdownForLoop",
  "LuauSparkdownWhileLoop",
  "LuauSparkdownRepeatLoop",
  "LuauSparkdownDoBlock",
  "LuauSparkdownChooseBlock",
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
  "LuauSparkdownSingleLineSequentialAlternatorBlock",
];

const HEADED_LINE_NAMES: SparkdownNodeName[] = [
  ...BLOCK_OPENER_NAMES,
  "LuauSparkdownElseifBlock",
  "LuauSparkdownElseBlock",
  "LuauSparkdownChooseThenClause",
];

const BLOCK_OPENERS = nodeNameSet(BLOCK_OPENER_NAMES);

const HEADED_LINES = nodeNameSet(HEADED_LINE_NAMES);

const TEXT_LINES = nodeNameSet(["ImplicitAction"]);

export const KEYWORD_LINES = nodeNameSet([
  ...HEADED_LINE_NAMES,
  "ImplicitAction",
  "LabelAnchor",
  "DoneStatement",
  "FinStatement",
  "LuauEndKeyword",
  "LuauUntilKeyword",
  "LuauStrayUntilStatement",
  "LuauSparkdownExplicitUntilCondition",
]);

const HEADER_KEYWORDS = nodeNameSet([
  "LuauIfKeyword",
  "LuauElseifKeyword",
  "LuauElseKeyword",
  "LuauForKeyword",
  "LuauWhileKeyword",
  "LuauRepeatKeyword",
  "LuauDoKeyword",
  "LuauChooseKeyword",
  "LuauThenKeyword",
  "LuauControlKeyword",
  "LuauLabelKeyword",
  "DoneKeyword",
  "FinKeyword",
]);

const CLOSER_WORDS = nodeNameSet(["LuauEndKeyword", "LuauUntilKeyword"]);

const BLOCK_WORDS = nodeNameSet([
  "LuauIfKeyword",
  "LuauElseifKeyword",
  "LuauElseKeyword",
  "LuauForKeyword",
  "LuauWhileKeyword",
  "LuauRepeatKeyword",
  "LuauDoKeyword",
  "LuauChooseKeyword",
  "LuauThenKeyword",
  "LuauControlKeyword",
  "LuauEndKeyword",
  "LuauUntilKeyword",
]);

const LOOP_BODIES = nodeNameSet(["LuauSparkdownDoBlock", "LuauSparkdownExplicitDoBlock"]);

const STORY_CLOSERS = /^(?:LuauSparkdown(?!Explicit)|(?:Scene|Branch)Block)/;

const STORY_BODIES = /^(?:(?:Scene|Branch)Block|LuauSparkdown(?!Explicit)\w*(?:Block|Loop|Clause|Lines))_content$/;

const FLOW_BLOCK = /^(?:Scene|Branch)Block$/;

const DELIMITER = /_(?:begin|end)(?:_c\d+)*$/;

const STORY_COMMENT = /\/\/(?=\s|$)/g;
const LUAU_COMMENT = /^\s*--/;
const COMMENTS_BEFORE_TEXT = /^(?:\s*(?:\/\*.*?\*\/|--\[(=*)\[.*?\]\1\])(?=\s*\S))+/;
const COMMENTS_AFTER_TEXT = /(?<=\S)(?:\s*\/\*(?:(?!\*\/).)*\*\/)+$/;
const FOREIGN_COMMENT = /^(?:--|\/\*)/;
const NAMES = /^[\p{L}_][\p{L}\p{N}_.]*(?:\s+(?:and|or|not)\s+[\p{L}_][\p{L}\p{N}_.]*)*$/u;
const SENTENCE_END = /(?:[!?…]|(?<!\.)\.)["'”’)\]]*$/u;
const endsAsSentence = (text: string): boolean => SENTENCE_END.test(text) && !/[([{]/.test(text);

const LOOP_VARIABLE = String.raw`[^\s=,:]+(?:\s*:[^=]*?)?`;
const LOOP_VARIABLES = new RegExp(String.raw`^\s*${LOOP_VARIABLE}(?:\s*,\s*${LOOP_VARIABLE})*\s*(?:=(?!=)|(?<=\s)in(?!\w))`);
const LOOP_NAMES = /^\s*[\p{L}_][\p{L}\p{N}_]*\s*(?:$|[\s,:=])/u;
const LOOP_VARIABLES_BEGUN = new RegExp(String.raw`^\s*(?:${LOOP_VARIABLE}\s*(?:,\s*${LOOP_VARIABLE}\s*)*,?\s*)?$`);
const STORY_VALUE_MARK = /[|"'`]|\[=*\[/;
const STRING = /^Luau\w*String$/;
const CLOSED_STRING = /^(?:(["'`])[^]*\1|\[(=*)\[[^]*\]\2\])$/;
const ALTERNATOR = /AlternatorBlock$/;
const TARGET = /->\s*[\p{L}_][\p{L}\p{N}_.]*/gu;
const PIECES =
  /(?<comment>--\[(?<dashes>=*)\[[^]*?\]\k<dashes>\]|\/\*[^]*?\*\/)|(?<unclosed>--\[=*\[|\/\*)|--[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`|\[(?<equals>=*)\[[^]*?\]\k<equals>\]|(?<bracket>[()[\]{}`])/g;
const ELSE_IF = /^if(?![\p{L}\p{N}_]).*(?<![\p{L}\p{N}_])then(?![\p{L}\p{N}_])/u;
const CODE_AFTER = new RegExp(
  [
    String.raw`(?:end|until|done|fin|else|do|repeat|choose)(?=\s|$)(?!\s+\p{L}+\s+\p{L})`,
    String.raw`(?:break|continue|return)(?=\s|$)(?!.*[.!?…]$)`,
    String.raw`(?:local|store|const)\s+\w+\s*[:=]`,
    String.raw`if\b.*\bthen\b`,
    String.raw`(?:for|while)\b.*\bdo\b`,
    String.raw`[\w.]+(?:\[[^\]]*\])?\s*(?:[-+*/%^]|//|\.\.)?=(?!=)`,
    String.raw`[\w.:]+\(`,
  ].map((form) => `^${form}`).join("|"),
  "u",
);

const CONTINUES_SENTENCE = /^(?:\p{Ll}|I(?![\p{L}\p{N}_]))/u;
const COUNTS_OR_PAUSES = /^(?:\d|[-–—]\s)/;
const NAMES_NEXT_PART: ReadonlySet<string> = new Set(["else", "then", "label"]);

const CHUNK = 160;
const MOST_VALUE_LINES = 100;

function lineStartOf(at: number, read: ReadText): number {
  for (let end = at; ; end -= CHUNK) {
    const from = Math.max(0, end - CHUNK);
    const text = read(from, end);
    const lineBreak = Math.max(text.lastIndexOf("\n"), text.lastIndexOf("\r"));
    if (lineBreak >= 0) return from + lineBreak + 1;
    if (from === 0) return 0;
  }
}

function lineEndOf(at: number, read: ReadText): number {
  for (let from = at; ; from += CHUNK) {
    const text = read(from, from + CHUNK);
    const lineBreak = text.search(/[\r\n]/);
    if (lineBreak >= 0) return from + lineBreak;
    if (text.length < CHUNK) return from + text.length;
  }
}

const BLOCK_COMMENT = /^SparkdownBlockComment(?:OnLine)?$/;

function enclosing(node: SyntaxNodeLike, isWanted: (name: string) => boolean): SyntaxNodeLike | null {
  let at: SyntaxNodeLike | null = node;
  while (at && !isWanted(at.name)) at = at.parent;
  return at;
}

function beginsLine(at: number, node: SyntaxNodeLike, read: ReadText, noteRead: NoteRead): boolean {
  const before = read(lineStartOf(at, read), at)
    .replace(/\/\*.*?\*\//g, asSpaces)
    .trimEnd();
  if (!before.endsWith("*/")) return before.trim() === "";
  const comment = enclosing(treeOf(node as SyntaxNode).resolveInner(lineStartOf(at, read) + before.length, -1), (name) => BLOCK_COMMENT.test(name));
  if (!comment) return false;
  const opened = comment.from + read(comment.from, comment.to).indexOf("/*");
  noteRead(opened, at);
  return beginsLine(opened, node, read, noteRead);
}

const SHOWN_AS_WRITTEN = /^(?:Luau\w*String|TextChunk|SparkdownBlockComment(?:OnLine)?|Luau(?:Block|Line|DocLine)Comment)$/;
const LINE_COMMENT = /^Sparkdown(?:Line|Inline)Comment/;

function withoutCommentsAfter(text: string): string {
  const written = text.trimEnd();
  return withoutClosedComments(written).trim() === "" ? written : written.replace(COMMENTS_AFTER_TEXT, "");
}

function withoutComment(from: number, node: SyntaxNodeLike, read: ReadText, isSentence: boolean): string {
  const text = read(from, lineEndOf(from, read));
  if (LUAU_COMMENT.test(withoutClosedComments(text))) return text.trimEnd();
  for (const { index } of text.matchAll(STORY_COMMENT)) {
    const inner = treeOf(node as SyntaxNode).resolveInner(from + index, 1);
    if (enclosing(inner, (name) => SHOWN_AS_WRITTEN.test(name))) continue;
    const before = withoutCommentsAfter(text.slice(0, index));
    if (isSentence || endsAsSentence(before) || enclosing(inner, (name) => LINE_COMMENT.test(name))) return before;
  }
  return withoutCommentsAfter(text);
}

function isStoryCloser(keyword: SyntaxNodeLike): boolean {
  let closed = keyword.parent;
  while (closed && DELIMITER.test(closed.name)) closed = closed.parent;
  if (!closed) return false;
  if (closed.name === "LuauFunctionDefinition") return STORY_BODIES.test(closed.parent?.name ?? "");
  return STORY_CLOSERS.test(closed.name) || closed.name === "LuauStrayUntilStatement";
}

const closesFunction = (keyword: SyntaxNodeLike): boolean => {
  let closed = keyword.parent;
  while (closed && DELIMITER.test(closed.name)) closed = closed.parent;
  return closed?.name === "LuauFunctionDefinition";
};

const inFunction = (node: SyntaxNodeLike): boolean => {
  for (let at = node.parent; at; at = at.parent) if (at.name === "LuauFunctionBody") return true;
  return false;
};

const asName = (text: string): string => "_".repeat(text.length);

const asArgument = (text: string): string => (text.length > 2 ? `(${"_".repeat(text.length - 2)})` : text);

const withStoryValuesNamed =
  (node: SyntaxNodeLike, read: ReadText): ReadText =>
  (from, to) => {
    let text = read(from, to).replace(TARGET, asName);
    if (STORY_VALUE_MARK.test(text)) treeOf(node as SyntaxNode).iterate({
      from,
      to,
      enter: (inner) => {
        if (inner.from < from || inner.to > to) return undefined;
        const start = inner.from - from;
        const end = inner.to - from;
        const written = text.slice(start, end);
        if (ALTERNATOR.test(inner.name)) text = text.slice(0, start) + written.replace(/\S[^]*$/, asName) + text.slice(end);
        else if (STRING.test(inner.name) && CLOSED_STRING.test(written)) text = text.slice(0, start) + asArgument(written) + text.slice(end);
        else return undefined;
        return false;
      },
    });
    return withoutClosedComments(text);
  };

interface Value {
  to: number;
  broken: boolean;
}

const CLOSED_BY: Readonly<Record<string, string>> = { "(": ")", "[": "]", "{": "}", "`": "`" };

const asSpaces = (text: string): string => text.replace(/[^\r\n]/g, " ");

function withoutClosedComments(text: string): string {
  if (!text.includes("--[") && !text.includes("/*")) return text;
  return text.replace(PIECES, (piece, ...rest) => ((rest.at(-1) as { comment?: string }).comment ? asSpaces(piece) : piece));
}

function isUnbalanced(text: string): boolean {
  const open: string[] = [];
  for (const { groups } of text.matchAll(PIECES)) {
    if (groups!["unclosed"]) return true;
    const bracket = groups!["bracket"];
    if (!bracket) continue;
    if (CLOSED_BY[bracket]) open.push(CLOSED_BY[bracket]);
    else if (open.length > 0 && open.pop() !== bracket) return true;
  }
  return open.length > 0;
}

const leavesBracket = (at: number, limit: number, read: ReadText): boolean => /^\s*[)\]}]/.test(read(at, limit));

function readValue(from: number, limit: number, read: ReadText): Value {
  const text = read(from, limit);
  const { expr, errors } = readLuauExpressionAfter(0, text, text.length);
  const end = luauPositionOffset(expr.location.end, text);
  const first = errors[0] ? luauPositionOffset(errors[0].location.begin, text) : text.length;
  const starts = text.search(/\S/);
  if (starts < 0 || first <= starts) return { to: from, broken: true };
  return { to: from + end, broken: first < end || (errors.length > 0 && first === end && /\bgot <eof>$/.test(errors[0]!.message)) };
}

const isBlank = (from: number, to: number, read: ReadText): boolean => {
  const rest = read(from, Math.max(from, to));
  return rest.trim() === "" || startsStoryComment(rest) || LUAU_COMMENT.test(rest);
};

function isDivisor(text: string): boolean {
  const { expr, errors } = readLuauExpressionAfter(0, text, text.length);
  const divisor = text.slice(0, luauPositionOffset(expr.location.end, text)).trim();
  return divisor !== "" && !NAMES.test(divisor) && !(errors[0] && luauPositionOffset(errors[0].location.begin, text) <= text.search(/\S/));
}

function withoutStoryComment(written: string, holdsArms = false): string {
  for (const { index } of written.matchAll(STORY_COMMENT)) {
    const after = written.slice(index + 2);
    if (!isUnbalanced(written.slice(0, index)) && !(holdsArms && after.includes("|")) && !isDivisor(after)) return written.slice(0, index);
  }
  return written;
}

function valueLineEnd(from: number, read: ReadText, holdsArms: boolean): number {
  const first = lineEndOf(from, read);
  if (!isUnbalanced(withoutStoryComment(read(from, first), holdsArms))) return first;
  let end = first;
  for (let lines = 1; lines < MOST_VALUE_LINES && isUnbalanced(read(from, end)); lines++) {
    const next = lineEndOf(end + 1, read);
    if (next <= end) break;
    end = next;
  }
  return isUnbalanced(read(from, end)) ? first : end;
}

function readHeldValue(node: SyntaxNodeLike, from: number, read: ReadText, holdsArms: boolean): Header | null {
  const lineTo = valueLineEnd(from, read, holdsArms);
  if (lineTo > lineEndOf(Math.max(from, node.to), read)) return null;
  const written = withoutStoryComment(read(from, lineTo), holdsArms);
  const limit = from + written.length;
  const value = readValue(from, limit, read);
  if (isUnbalanced(written) || isUnbalanced(read(from, value.to)) || leavesBracket(value.to, limit, read)) return null;
  if (!isBlank(value.to, limit, read)) {
    const blank = /^\s*/.exec(read(value.to, limit))![0].length;
    return { to: value.to + blank, complete: value.to > from, touches: blank === 0 };
  }
  return value.broken && endsAsSentence(written.trim()) ? { to: from, complete: false } : { to: lineTo, complete: true };
}

const WORDS = /^\s*[\p{L}"'“‘][\p{L}\p{N}_\s,;'’‘"“”!?…–—-]*$/u;
const ASKS_FOR_MORE = /(?:[-–—]|(?<![\p{L}\p{N}_])(?:and|or|in))\s*$/u;
const isWordy = (written: string): boolean => WORDS.test(written) && !ASKS_FOR_MORE.test(written);

function conditionHeader(node: SyntaxNodeLike, from: number, closer: SyntaxNodeLike | null, read: ReadText, readWritten: ReadText): Header | null {
  const part = closer ? read(closer.from, closer.to) : undefined;
  const limit = closer?.from ?? from + withoutStoryComment(read(from, lineEndOf(from, read))).length;
  const value = readValue(from, limit, read);
  const whole = isBlank(value.to, limit, read) && !value.broken;
  if (closer) return whole || isWordy(readWritten(from, limit)) ? { part, to: closer.to, complete: whole } : null;
  const written = read(from, limit);
  if (isUnbalanced(written) || leavesBracket(value.to, limit, read)) return null;
  if (/(?<!\w)(?:then|do)(?!\w)/.test(written) && !endsAsSentence(written.trim())) return null;
  const isProse = !isBlank(value.to, limit, read) || (value.broken && endsAsSentence(written.trim()));
  return isProse && node.to > from ? { to: from, complete: false } : null;
}

function countLoopValues(from: number, limit: number, read: ReadText): number {
  let at = from;
  for (let values = 1; ; values++) {
    const value = readValue(at, limit, read);
    if (value.to === at || value.broken) return 0;
    const comma = /^\s*,/.exec(read(value.to, limit));
    if (!comma) return isBlank(value.to, limit, read) ? values : 0;
    at = value.to + comma[0].length;
  }
}

function holdsLoop(from: number, limit: number, read: ReadText): boolean {
  const variables = LOOP_VARIABLES.exec(read(from, limit))?.[0];
  if (variables === undefined || !LOOP_NAMES.test(variables)) return false;
  const values = countLoopValues(from + variables.length, limit, read);
  return variables.endsWith("=") ? values === 2 || values === 3 : values > 0;
}

function forHeader(from: number, closer: SyntaxNodeLike | null, read: ReadText, readWritten: ReadText): Header | null {
  const limit = closer?.from ?? from + withoutStoryComment(read(from, lineEndOf(from, read))).length;
  const written = read(from, limit);
  const isLoop = LOOP_VARIABLES.test(written);
  if (closer) {
    const complete = holdsLoop(from, limit, read);
    return complete || isWordy(readWritten(from, limit)) ? { part: "do", to: closer.to, complete } : null;
  }
  if (isUnbalanced(written) || (LOOP_VARIABLES_BEGUN.test(written) && !SENTENCE_END.test(written.trim().replace(/,$/, "")))) return null;
  if (!isLoop) return { to: from, complete: false };
  let at = from + LOOP_VARIABLES.exec(written)![0].length;
  for (;;) {
    const value = readValue(at, limit, read);
    const comma = /^\s*,/.exec(read(value.to, limit));
    if (!comma) return isBlank(value.to, limit, read) && !(value.broken && endsAsSentence(written.trim())) ? null : { to: from, complete: false };
    if (value.to === at) return null;
    at = value.to + comma[0].length;
  }
}

function headerCloser(node: SyntaxNodeLike): SyntaxNodeLike | null {
  const content = findChildByName(node, `${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name === "LuauSparkdownExplicitIfCondition") {
      const end = findChildByName(child, `${child.name}_end`);
      return (end && getDescendent("LuauThenKeyword", end)) ?? null;
    }
    if (LOOP_BODIES.has(child.name)) {
      const begin = findChildByName(child, `${child.name}_begin`);
      return (begin && getDescendent("LuauDoKeyword", begin)) ?? null;
    }
  }
  return null;
}

function headerOf(node: SyntaxNodeLike, keyword: SyntaxNodeLike, name: string, read: ReadText): Header | null {
  const lineTo = lineEndOf(keyword.to, read);
  const readNamed = withStoryValuesNamed(node, read);
  switch (name) {
    case "if":
    case "elseif":
      return conditionHeader(node, keyword.to, headerCloser(node), readNamed, read);
    case "for":
    case "while": {
      const closer = headerCloser(node);
      const headerTo = (end: SyntaxNodeLike | null) => (name === "for" ? forHeader(keyword.to, end, readNamed, read) : conditionHeader(node, keyword.to, end, readNamed, read));
      const header = headerTo(closer);
      return closer && closer.from > lineTo && !header?.complete ? headerTo(null) : header;
    }
    case "until":
    case "match":
    case "plural":
      return readHeldValue(node, keyword.to, readNamed, name !== "until");
    case "queue":
    case "cycle":
    case "chain":
    case "shuffle": {
      const begin = findChildByName(node, `${node.name}_begin`)!;
      let to = keyword.to;
      findFrom(begin, (inner) => {
        if (HEADER_KEYWORDS.has(inner.name)) to = Math.max(to, inner.to);
        return false;
      });
      return { part: read(keyword.from, to).trim().replace(/\s+/g, " "), to, complete: true };
    }
    case "then": {
      const begin = findChildByName(node, `${node.name}_begin`)!;
      const label = getDescendent("Label", begin);
      return { to: label ? label.from + read(label.from, label.to).trimEnd().length : keyword.to, complete: true };
    }
    case "label": {
      const place = getDescendent("LabelDeclarationName", node);
      return { part: place && read(place.from, place.to), to: place?.to ?? keyword.to, complete: place !== undefined };
    }
    default:
      return { to: keyword.to, complete: true };
  }
}

function closerOf(node: SyntaxNodeLike): SyntaxNodeLike | null {
  const end = findChildByName(node, `${node.name}_end`);
  if (end && end.from < end.to) return end;
  const content = findChildByName(node, `${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    const closer = LOOP_BODIES.has(child.name) ? closerOf(child) : null;
    if (closer) return closer;
  }
  return null;
}

function closesOnLine(node: SyntaxNodeLike, lineTo: number): boolean {
  const closer = closerOf(node);
  return closer !== null && closer.from < lineTo;
}

const indentOf = (at: number, read: ReadText): number => /^[ \t]*/.exec(read(lineStartOf(at, read), at))![0].length;

const indentOfNode = (node: SyntaxNodeLike, read: ReadText): number => indentOf(node.from + read(node.from, node.to).search(/\S/), read);

function closesOwnBlock(node: SyntaxNodeLike, read: ReadText): boolean {
  const block = enclosing(node, (name) => BLOCK_OPENERS.has(name));
  const closer = block && closerOf(block);
  if (!block || !closer) return false;
  const indent = indentOfNode(block, read);
  const flow = enclosing(block, (name) => FLOW_BLOCK.test(name));
  return indentOfNode(closer, read) >= indent && (flow === null || indent > indentOfNode(flow, read));
}

function readsAsProse(name: string, header: Header, rest: string, text: string, isWhole: boolean): boolean {
  if (isWhole) return header.part !== "then" && header.part !== "do" && !text.includes("|") && (!header.complete || (CONTINUES_SENTENCE.test(text) && endsAsSentence(text)));
  if (!header.complete) return true;
  if (header.part === "then" || header.part === "do") return false;
  if (header.touches ?? !/^[\s;)\]}]/.test(rest)) return true;
  if (!NAMES_NEXT_PART.has(name) && COUNTS_OR_PAUSES.test(text) && endsAsSentence(text)) return true;
  return CONTINUES_SENTENCE.test(text) && !CODE_AFTER.test(text);
}

function holdsWord(from: number, to: number, node: SyntaxNodeLike, words: ReadonlySet<string>): boolean {
  let holds = false;
  treeOf(node as SyntaxNode).iterate({ from, to, enter: (inner) => !holds && !(holds = inner.from >= from && inner.to <= to && words.has(inner.name)) });
  return holds;
}

function readText(node: SyntaxNodeLike, read: ReadText): KeywordLine | null {
  const word = FIRST_KEYWORD.exec(read(node.from, node.to));
  if (!word || (node.from > 0 && !/[\r\n]/.test(read(node.from - 1, node.from)))) return null;
  const keyword = word[1]!;
  const from = node.from + word[0].length - keyword.length;
  const written = withoutComment(from, node, read, true);
  const to = from + written.length;
  const text = written.slice(keyword.length).trimStart();
  return { keyword, from, to, rest: { from: to - text.length, to, text }, is: "prose", opens: false };
}

function isReadWithCondition(until: SyntaxNodeLike): boolean {
  let closed = until.parent;
  while (closed && DELIMITER.test(closed.name)) closed = closed.parent;
  return closed?.name === "LuauStrayUntilStatement" || (closed as SyntaxNode | null)?.nextSibling?.name === "LuauSparkdownExplicitUntilCondition";
}

function closerWord(node: SyntaxNodeLike): SyntaxNodeLike | null | undefined {
  if (node.name === "LuauEndKeyword") return node;
  if (node.name === "LuauUntilKeyword") return isReadWithCondition(node) ? null : node;
  if (node.name === "LuauStrayUntilStatement") return getDescendent("LuauUntilKeyword", node) ?? null;
  if (node.name !== "LuauSparkdownExplicitUntilCondition") return undefined;
  const loop = (node as SyntaxNode).prevSibling;
  const end = loop && findChildByName(loop, `${loop.name}_end`);
  return (end && getDescendent("LuauUntilKeyword", end)) ?? null;
}

function keywordOf(node: SyntaxNodeLike, read: ReadText, noteRead: NoteRead): SyntaxNodeLike | null {
  const closer = closerWord(node);
  const isCloser = closer !== undefined;
  const keyword = isCloser ? closer : findFrom(findChildByName(node, `${node.name}_begin`) ?? node, (inner) => HEADER_KEYWORDS.has(inner.name));
  if (!keyword || !beginsLine(keyword.from, node, read, noteRead)) return null;
  return inFunction(node) || (isCloser && !isStoryCloser(keyword)) ? null : keyword;
}

function textAfter(from: number, node: SyntaxNodeLike, read: ReadText, isSentence: boolean): { text: string; to: number } {
  const written = withoutComment(from, node, read, isSentence);
  const holdsText = withoutClosedComments(written).trim() !== "";
  const comments = holdsText ? (COMMENTS_BEFORE_TEXT.exec(written)?.[0].length ?? 0) : 0;
  return { text: written.slice(comments).trimStart(), to: from + written.length };
}

export function readKeywordLine(node: SyntaxNodeLike, read: ReadText, noteRead: NoteRead = () => {}): KeywordLine | null {
  if (TEXT_LINES.has(node.name)) return readText(node, read);
  const keyword = keywordOf(node, read, noteRead);
  if (!keyword) return null;
  const name = read(keyword.from, keyword.to);
  const header = headerOf(node, keyword, name, read);
  if (!header) return null;
  const lineTo = lineEndOf(header.to, read);
  const rest = read(header.to, lineTo);
  if (rest.trim() === "" || startsStoryComment(rest)) return null;
  const isWhole = BLOCK_OPENERS.has(node.name) && closesOnLine(node, lineTo);
  const sentence = textAfter(header.to, node, read, true);
  const isSentence = lineEndOf(keyword.to, read) === lineTo && readsAsProse(name, header, rest, sentence.text, isWhole);
  const { text, to } = isSentence ? sentence : textAfter(header.to, node, read, false);
  const line = {
    keyword: name,
    ...(header.part !== undefined ? { part: header.part } : {}),
    from: keyword.from,
    to,
    rest: { from: to - text.length, to, text },
  };
  if (name === "else" && ELSE_IF.test(text)) return { ...line, is: "elseif", opens: !closesOwnBlock(node, read) };
  if (FOREIGN_COMMENT.test(text)) return closesFunction(keyword) && text.startsWith("--") ? null : { ...line, is: "comment", opens: false };
  if (isSentence) return { ...line, is: "prose", opens: false, ...(holdsWord(keyword.from, to, node, BLOCK_WORDS) ? { misreads: "the scene" } : {}) };
  return { ...line, ...bodyOnLine(node, { name, text, isWhole }, { from: line.rest.from, to, lineTo }, read) };
}

type TextOnLine = Pick<KeywordLine, "is" | "opens" | "misreads">;

function bodyOnLine(
  node: SyntaxNodeLike,
  { name, text, isWhole }: { name: string; text: string; isWhole: boolean },
  { from, to, lineTo }: { from: number; to: number; lineTo: number },
  read: ReadText,
): TextOnLine {
  const isBlock = BLOCK_OPENERS.has(node.name);
  const holdsCloser = holdsWord(from, to, node, CLOSER_WORDS);
  const isSaid = endsAsSentence(text) && ((holdsCloser && !isWhole) || (name === "end" && /^[^\p{L}]*\p{L}/u.test(text) && !/^\p{L}/u.test(text)));
  const endsBlock = isSaid || (isBlock && !isWhole && node.to <= lineTo + 1);
  return {
    is: isBlock && (holdsCloser || text.startsWith("|")) ? "block" : "text",
    opens: isBlock && !isWhole && !closesOwnBlock(node, read),
    ...(endsBlock ? { misreads: "lines outside it" } : {}),
  };
}

export function holdsOpenKeywordLine(block: SyntaxNodeLike, read: ReadText): boolean {
  const cursor = (block as SyntaxNode).cursor();
  do {
    if (HEADED_LINES.has(cursor.name) && readKeywordLine(cursor.node, read)?.opens) return true;
  } while (cursor.next() && cursor.from < block.to);
  return false;
}
