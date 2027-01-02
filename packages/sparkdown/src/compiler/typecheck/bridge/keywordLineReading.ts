import type { SyntaxNode } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { startsComment } from "../../syntax/codeComments";
import { findChildByName, findFrom, treeOf } from "../../syntax/cstTraversal";
import { nodeNameSet } from "../../syntax/ruleNames";
import { FIRST_KEYWORD } from "../../syntax/storyBlocks";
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
  is: "text" | "prose" | "comment" | "block" | "elseif" | "flow";
  opensBlock: boolean;
  markWidth?: number;
}

interface Header {
  part?: string;
  to: number;
  text: SyntaxNodeLike | null;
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
];

const HEADED_LINE_NAMES: SparkdownNodeName[] = [
  ...BLOCK_OPENER_NAMES,
  "LuauSparkdownElseifBlock",
  "LuauSparkdownElseBlock",
  "LuauSparkdownChooseThenClause",
];

const BLOCK_OPENERS = nodeNameSet(BLOCK_OPENER_NAMES);

const ARM_MARKS = nodeNameSet(["LuauAlternatorSeparator"]);

const STORY_SETS = nodeNameSet(["LuauSparkdownConditionalAlternatorBlock", "LuauSparkdownSequentialAlternatorBlock"]);

const OPTION_TEXT = "ChoiceStartText";

const OPTION_MARKS = nodeNameSet(["ChoiceMark"]);

const TEXT_LINES = nodeNameSet(["ImplicitAction", OPTION_TEXT]);

export const KEYWORD_LINES = nodeNameSet([
  ...HEADED_LINE_NAMES,
  "ImplicitAction",
  OPTION_TEXT,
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

const LOOP_BODIES = nodeNameSet(["LuauSparkdownDoBlock", "LuauSparkdownExplicitDoBlock"]);

const STORY_CLOSERS = /^(?:LuauSparkdown(?!Explicit)|(?:Scene|Branch)Block)/;

const STORY_BODIES = /^(?:(?:Scene|Branch)Block|LuauSparkdown(?!Explicit)\w*(?:Block|Loop|Clause|Lines))_content$/;

const FLOW_BLOCK = /^(?:Scene|Branch)Block$/;

const DELIMITER = /_(?:begin|end)(?:_c\d+)*$/;

const COMMENTS = /\/\*(?:(?!\*\/).)*\*\/|--\[(=*)\[.*?\]\1\]/gs;
const COMMENTS_AFTER_TEXT = /\s*(?:\/\*(?:(?!\*\/).)*\*\/\s*)*(?:\/\/(?=\s|$).*)?$/;
const SENTENCE_END = /(?:[!?…]|(?<!\.)\.)["'”’)\]]*$/u;
const endsAsSentence = (text: string): boolean => SENTENCE_END.test(text) && !/[([{]/.test(text);

const LOOP_VARIABLE = String.raw`[^\s=,:]+(?:\s*:[^=]*?)?`;
const LOOP_VARIABLES = new RegExp(String.raw`^\s*${LOOP_VARIABLE}(?:\s*,\s*${LOOP_VARIABLE})*\s*(?:=(?!=)|(?<=\s)in(?!\w))`);
const STORY_VALUE_MARK = /[|"'`]|\[=*\[/;
const STRING = /^Luau\w*String$/;
const CLOSED_STRING = /^(?:(["'`])[^]*\1|\[(=*)\[[^]*\]\2\])$/;
const ALTERNATOR = /AlternatorBlock$/;
const TARGET = /->\s*[\p{L}_][\p{L}\p{N}_.]*/gu;
const CLOSER = String.raw`(?<![\p{L}\p{N}_])(?:end|until)(?![\p{L}\p{N}_])`;
const ONE_LINE_BLOCK = new RegExp(
  String.raw`^(?:(?:if|for|while|do|repeat|queue|cycle|chain|shuffle|match|plural|local|store|const|return|break|continue)(?![\p{L}\p{N}_]).*|[\w.[\]]+\s*(?:[-+*/\\%^]|//|\.\.)?=(?!=).*)?${CLOSER}`,
  "u",
);
const FLOW_WORDS: ReadonlySet<string> = new Set(["scene", "branch"]);
const ELSE_IF = /^if(?![\p{L}\p{N}_]).*(?<![\p{L}\p{N}_])then(?![\p{L}\p{N}_])/u;
const CODE_AFTER = new RegExp(
  [
    String.raw`(?:end|until|done|fin|else|do|repeat|choose)(?=\s|$)(?!\s+\p{L}+\s+\p{L})`,
    String.raw`(?:break|continue|return)(?=\s|$)(?!.*[.!?…]$)`,
    String.raw`(?:local|store|const)\s+\w+\s*[:=]`,
    String.raw`if\b.*\bthen\b`,
    String.raw`(?:for|while)\b.*\bdo\b`,
    String.raw`[\w.]+(?:\[[^\]]*\])?\s*(?:[-+*/\\%^]|//|\.\.)?=(?!=)`,
    String.raw`[\w.:]+\(`,
  ].map((form) => `^${form}`).join("|"),
  "u",
);

const CONTINUES_SENTENCE = /^(?:\p{Ll}|I(?![\p{L}\p{N}_]))/u;
const COUNTS_OR_PAUSES = /^(?:\d|[-–—]\s)/;
const NAMES_NEXT_PART: ReadonlySet<string> = new Set(["else", "then", "label"]);

const CHUNK = 160;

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

function armMarkOf(inner: SyntaxNodeLike): SyntaxNodeLike | null {
  const mark = enclosing(inner, (name) => ARM_MARKS.has(name));
  const set = mark && enclosing(mark, (name) => ALTERNATOR.test(name));
  return set && STORY_SETS.has(set.name) ? mark : null;
}

const lineMarkOf = (inner: SyntaxNodeLike): SyntaxNodeLike | null => enclosing(inner, (name) => OPTION_MARKS.has(name)) ?? armMarkOf(inner);

const LINE_MARK = /[|*+]/;

interface LineStart {
  markWidth?: number;
}

function lineBegunAt(at: number, node: SyntaxNodeLike, read: ReadText, noteRead: NoteRead): LineStart | null {
  const line: LineStart = {};
  for (let start = at; ; ) {
    const lineStart = lineStartOf(start, read);
    const before = read(lineStart, start).trimEnd();
    if (before === "") return line;
    const inner = treeOf(node as SyntaxNode).resolveInner(lineStart + before.length, -1);
    const comment = enclosing(inner, (name) => BLOCK_COMMENT.test(name));
    const mark = comment ? null : lineMarkOf(inner);
    if (!comment && !mark) return null;
    if (mark && line.markWidth === undefined && lineStart === lineStartOf(at, read)) line.markWidth = before.length;
    start = mark ? mark.from + read(mark.from, mark.to).search(LINE_MARK) : comment!.from + read(comment!.from, comment!.to).indexOf("/*");
    noteRead(start, at);
  }
}

function followsLineStart(at: number, node: SyntaxNodeLike, read: ReadText): boolean {
  const lineStart = lineStartOf(at, read);
  const before = read(lineStart, at).trimEnd();
  return before === "" || lineMarkOf(treeOf(node as SyntaxNode).resolveInner(lineStart + before.length, -1)) !== null;
}

function isStoryCloser(keyword: SyntaxNodeLike, read: ReadText, noteRead: NoteRead): boolean {
  let closed = keyword.parent;
  while (closed && DELIMITER.test(closed.name)) closed = closed.parent;
  if (!closed) return false;
  if (closed.name === "LuauFunctionDefinition") {
    const isInStory = STORY_BODIES.test(closed.parent?.name ?? "");
    if ((isInStory || !closed.parent?.parent) && read(keyword.to, lineEndOf(keyword.to, read)).trim() !== "") noteRead(0, keyword.to);
    return isInStory;
  }
  return STORY_CLOSERS.test(closed.name) || closed.name === "LuauStrayUntilStatement";
}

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

const withoutClosedComments = (text: string): string => text.replace(COMMENTS, (comment) => comment.replace(/[^\r\n]/g, " "));

interface Value {
  to: number;
  broken: boolean;
}

function readValue(from: number, limit: number, read: ReadText): Value {
  const text = read(from, limit);
  const { expr, errors } = readLuauExpressionAfter(0, text, text.length);
  const end = luauPositionOffset(expr.location.end, text);
  const first = errors[0] ? luauPositionOffset(errors[0].location.begin, text) : text.length;
  const starts = text.search(/\S/);
  if (starts < 0 || first <= starts) return { to: from, broken: true };
  return { to: from + end, broken: first < end || (errors.length > 0 && first === end && /\bgot <eof>$/.test(errors[0]!.message)) };
}

function hasLuauError(from: number, to: number, read: ReadText): boolean {
  const value = readValue(from, to, read);
  return read(from, to).trim() !== "" && (value.broken || /^\s*[)\]}]/.test(read(value.to, to)));
}

function holdsLoopValues(from: number, limit: number, read: ReadText): boolean {
  for (let at = from; ; ) {
    const value = readValue(at, limit, read);
    if (value.to === at) return false;
    const comma = /^\s*,/.exec(read(value.to, limit));
    if (!comma) return !value.broken && read(value.to, limit).trim() === "";
    at = value.to + comma[0].length;
  }
}

function holdsWhole(name: string, from: number, to: number, read: ReadText): boolean {
  if (name !== "for") {
    const value = readValue(from, to, read);
    return !value.broken && value.to > from && read(value.to, to).trim() === "";
  }
  const variables = LOOP_VARIABLES.exec(read(from, to));
  return variables !== null && holdsLoopValues(from + variables[0].length, to, read);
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

const TEXT_AFTER = nodeNameSet(["TextAfterKeyword"]);

const VALUE_HOLDERS = nodeNameSet(["LuauSparkdownExplicitIfCondition", "LuauSparkdownExplicitLoopCondition", "LuauSparkdownConditionalAlternatorHead"]);

const COMMENT = /^(?:Sparkdown|Luau)\w*Comment$/;

function textRightAfter(from: number, node: SyntaxNodeLike, read: ReadText): SyntaxNodeLike | null {
  for (let at = from; ; ) {
    const blank = /^[^\S\r\n]*/.exec(read(at, lineEndOf(at, read)))![0].length;
    at += blank;
    const inner = treeOf(node as SyntaxNode).resolveInner(at, 1);
    const text = enclosing(inner, (name) => TEXT_AFTER.has(name));
    if (text && text.from <= at && at < text.to) return text;
    const comment = enclosing(inner, (name) => COMMENT.test(name));
    if (!comment || comment.to <= at) return null;
    at = comment.to;
  }
}

function textInHeader(node: SyntaxNodeLike): SyntaxNodeLike | null {
  const content = findChildByName(node, `${node.name}_content`);
  const holder = node.name === "LuauSparkdownExplicitUntilCondition" || node.name === "LuauStrayUntilStatement" ? node : content && findFirst(content, VALUE_HOLDERS);
  return holder && findFrom(holder, (inner) => TEXT_AFTER.has(inner.name));
}

function textInEnd(node: SyntaxNodeLike): SyntaxNodeLike | null {
  const end = BLOCK_OPENERS.has(node.name) ? findChildByName(node, `${node.name}_end`) : null;
  return end && findFrom(end, (inner) => TEXT_AFTER.has(inner.name));
}

function findFirst(content: SyntaxNodeLike, names: ReadonlySet<string>): SyntaxNodeLike | null {
  let child = content.firstChild;
  while (child && !names.has(child.name)) child = child.nextSibling;
  return child;
}

function headerOf(node: SyntaxNodeLike, keyword: SyntaxNodeLike, name: string, read: ReadText): Header | null {
  const readNamed = withStoryValuesNamed(node, read);
  switch (name) {
    case "if":
    case "elseif":
    case "for":
    case "while": {
      const closer = headerCloser(node);
      if (!closer) return { to: keyword.to, text: textInHeader(node), complete: false };
      const part = read(closer.from, closer.to);
      return { part, to: closer.to, text: textRightAfter(closer.to, node, read), complete: holdsWhole(name, keyword.to, closer.from, readNamed) };
    }
    case "until":
    case "match":
    case "plural": {
      const text = textInHeader(node) ?? textInEnd(node) ?? textRightAfter(keyword.to, node, read);
      if (!text || (CODE_AFTER.test(read(text.from, text.to)) && hasLuauError(keyword.to, text.from, readNamed))) return null;
      return { to: text.from, text, complete: holdsWhole(name, keyword.to, text.from, readNamed), touches: !/\s$/.test(withoutClosedComments(read(text.from - 1, text.from))) };
    }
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
      return { part: read(keyword.from, to).trim().replace(/\s+/g, " "), to, text: textRightAfter(to, node, read), complete: true };
    }
    case "label": {
      const place = getDescendent("LabelDeclarationName", node);
      const to = place?.to ?? keyword.to;
      return { part: place && read(place.from, place.to), to, text: textRightAfter(to, node, read), complete: place !== undefined };
    }
    case "done":
    case "fin": {
      const text = textRightAfter(keyword.to, node, read);
      return { to: keyword.to, text, complete: true, touches: !/^\s/.test(read(keyword.to, keyword.to + 1)) };
    }
    default:
      return { to: keyword.to, text: textRightAfter(keyword.to, node, read), complete: true };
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

const indentOf = (at: number, read: ReadText): number => /^[ \t]*/.exec(read(lineStartOf(at, read), at))![0].length;

const indentOfNode = (node: SyntaxNodeLike, read: ReadText): number => indentOf(node.from + read(node.from, node.to).search(/\S/), read);

function closesOwnBlock(node: SyntaxNodeLike, read: ReadText): boolean {
  const block = enclosing(node, (name) => BLOCK_OPENERS.has(name));
  const closer = block && closerOf(block);
  if (!block || !closer) return false;
  return indentOfNode(closer, read) >= indentOfNode(block, read);
}

function isIndented(node: SyntaxNodeLike, read: ReadText): boolean {
  const flow = enclosing(node, (name) => FLOW_BLOCK.test(name));
  return flow !== null && indentOfNode(node, read) > indentOfNode(flow, read);
}

function readsAsProse(name: string, header: Header, rest: string, text: string, isWhole: boolean): boolean {
  if (isWhole) return header.part !== "then" && header.part !== "do" && !text.includes("|") && (!header.complete || (CONTINUES_SENTENCE.test(text) && endsAsSentence(text)));
  if (!header.complete) return true;
  if (header.part === "then" || header.part === "do") return false;
  if (header.touches ?? !/^[\s;)\]}]/.test(rest)) return true;
  if (!NAMES_NEXT_PART.has(name) && COUNTS_OR_PAUSES.test(text) && endsAsSentence(text)) return true;
  return CONTINUES_SENTENCE.test(text) && !CODE_AFTER.test(text);
}

const startsLine = (at: number, read: ReadText): boolean => read(lineStartOf(at, read), at).trim() === "";

function readText(node: SyntaxNodeLike, read: ReadText, noteRead: NoteRead): KeywordLine | null {
  const word = FIRST_KEYWORD.exec(read(node.from, node.to));
  if (node.name === OPTION_TEXT && (word?.[1] !== "label" || startsLine(node.from, read))) return null;
  const line = word && followsLineStart(node.from, node, read) ? lineBegunAt(node.from, node, read, noteRead) : null;
  if (!word || !line) return null;
  const keyword = word[1]!;
  const from = node.from + word[0].length - keyword.length;
  const rest = read(from, lineEndOf(from, read));
  const written = rest.replace(COMMENTS_AFTER_TEXT, "").trimEnd();
  const to = from + written.length;
  const text = written.slice(keyword.length).trimStart();
  const is = FLOW_WORDS.has(keyword) && line.markWidth !== undefined ? "flow" : "prose";
  return { keyword, from, to, rest: { from: to - text.length, to, text }, is, opensBlock: false, ...line };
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

interface FirstKeyword {
  keyword: SyntaxNodeLike;
  line: LineStart;
  startsLine: boolean;
}

function keywordOf(node: SyntaxNodeLike, read: ReadText, noteRead: NoteRead): FirstKeyword | null {
  const closer = closerWord(node);
  const isCloser = closer !== undefined;
  const keyword = isCloser ? closer : findFrom(findChildByName(node, `${node.name}_begin`) ?? node, (inner) => HEADER_KEYWORDS.has(inner.name));
  const line = keyword && lineBegunAt(keyword.from, node, read, noteRead);
  if (!keyword || (!line && !ALTERNATOR.test(node.name))) return null;
  return inFunction(node) || (isCloser && !isStoryCloser(keyword, read, noteRead)) ? null : { keyword, line: line ?? {}, startsLine: line !== null };
}

function lastTextFrom(first: SyntaxNodeLike, read: ReadText): number {
  for (let text = first; ; ) {
    const next = textRightAfter(text.to, text, read);
    if (!next || next.from < text.to) return Math.min(text.to, lineEndOf(text.from, read));
    text = next;
  }
}

export function readKeywordLine(node: SyntaxNodeLike, read: ReadText, noteRead: NoteRead = () => {}): KeywordLine | null {
  if (TEXT_LINES.has(node.name)) return readText(node, read, noteRead);
  const first = keywordOf(node, read, noteRead);
  if (!first) return null;
  const { keyword } = first;
  const name = read(keyword.from, keyword.to);
  const header = headerOf(node, keyword, name, read);
  if (!header?.text) return null;
  const from = header.text.from + read(header.text.from, header.text.to).search(/\S/);
  const to = lastTextFrom(header.text, read);
  const text = read(from, to).trimEnd();
  const isBlock = BLOCK_OPENERS.has(node.name);
  const isWhole = isBlock && (closerOf(node)?.from ?? Infinity) <= from;
  const isComment = startsComment(text) || text.startsWith("/*");
  const isSentence = first.startsLine && !isComment && lineEndOf(keyword.to, read) === lineEndOf(from, read) && readsAsProse(name, header, read(header.to, to), text, isWhole);
  const line = {
    keyword: name,
    ...(header.part !== undefined ? { part: header.part } : {}),
    from: keyword.from,
    to: from + text.length,
    rest: { from, to: from + text.length, text },
    ...first.line,
  };
  if (name === "else" && ELSE_IF.test(text)) return { ...line, is: "elseif", opensBlock: !isIndented(node, read) || !closesOwnBlock(node, read) };
  if (isComment) return { ...line, is: "comment", opensBlock: false };
  if (isSentence) return { ...line, is: "prose", opensBlock: isBlock };
  return {
    ...line,
    is: isBlock && (isWhole || text.startsWith("|") || ONE_LINE_BLOCK.test(text)) ? "block" : "text",
    opensBlock: isBlock && !isWhole && !closesOwnBlock(node, read),
  };
}

export function readKeywordLineAt(offset: number, inTreeOf: SyntaxNodeLike, read: ReadText, noteRead: NoteRead): KeywordLine | null {
  for (let at: SyntaxNodeLike | null = treeOf(inTreeOf as SyntaxNode).resolveInner(offset, 1); at; at = at.parent) {
    const line = KEYWORD_LINES.has(at.name) ? readKeywordLine(at, read, noteRead) : null;
    if (line?.from === offset) return line;
  }
  return null;
}
