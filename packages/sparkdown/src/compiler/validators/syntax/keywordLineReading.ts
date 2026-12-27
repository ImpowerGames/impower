import type { SyntaxNode } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { findChildByName, findFrom, treeOf } from "../../syntax/cstTraversal";
import { nodeNameSet } from "../../syntax/ruleNames";
import { startsStoryComment } from "../../syntax/storyBlocks";
import type { SparkdownNodeName } from "../../types/documentTypes";
import { luauPositionOffset, readLuauExpressionAfter } from "../../typecheck/bridge/readLuauAst";

type ReadText = (from: number, to: number) => string;

export interface KeywordLine {
  keyword: string;
  part?: string;
  from: number;
  to: number;
  rest: { from: number; to: number; text: string };
  is: "text" | "prose" | "comment" | "block" | "elseif" | "note";
  opens: boolean;
}

interface Header {
  part?: string;
  to: number;
  complete: boolean;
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

const DELIMITER = /_(?:begin|end)(?:_c\d+)*$/;

const TEXT_FIRST_WORD =
  /^[ \t]*(scene|branch|choose|if|elseif|else|for|while|do|repeat|queue|cycle|chain|shuffle|match|plural|end|until|label|done|fin)(?![\p{L}\p{M}\p{N}_])/u;

const TRAILING_COMMENT = /\s*\/\/(?=\s|$).*$/;
const LUAU_COMMENT = /^\s*--/;
const STORY_COMMENT_MARK = /\/[/*]/;
const FOREIGN_COMMENT = /^(?:--|\/\*)/;
const SENTENCE_END = /(?:[!?,;:…]|(?<!\.)\.)["'”’)\]]*$/u;
const LOOP_VARIABLE = String.raw`[^\s=,:]+(?:\s*:[^=]*?)?`;
const LOOP_VARIABLES = new RegExp(String.raw`^\s*${LOOP_VARIABLE}(?:\s*,\s*${LOOP_VARIABLE})*\s*(?:=(?!=)|(?<=\s)in(?!\w))`);
const LOOP_VARIABLES_BEGUN = new RegExp(String.raw`^\s*(?:${LOOP_VARIABLE}\s*(?:,\s*${LOOP_VARIABLE}\s*)*,?\s*)?$`);
const ALTERNATOR = /AlternatorBlock$/;
const TARGET = /->\s*[\p{L}_][\p{L}\p{N}_.]*/gu;
const BRACKETS = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`|\[(=*)\[[^]*?\]\1\]|[()[\]{}`]/g;
const CLOSER_WORD = /(?<![\p{L}\p{N}_])(?:end|until)(?![\p{L}\p{N}_])/u;
const ELSE_IF = /^if(?![\p{L}\p{N}_]).*(?<![\p{L}\p{N}_])then(?![\p{L}\p{N}_])/u;
const CODE_AFTER = new RegExp(
  [
    String.raw`(?:end|until|done|fin|else|do|repeat|choose)(?=\s|$)(?!\s+\p{L}+\s+\p{L})`,
    String.raw`(?:local|store|const)\s+\w+\s*[:=]`,
    String.raw`if\b.*\bthen\b`,
    String.raw`(?:for|while)\b.*\bdo\b`,
    String.raw`[\w.]+(?:\[[^\]]*\])?\s*(?:[-+*/%^]|//|\.\.)?=(?!=)`,
    String.raw`[\w.:]+\(`,
  ].map((form) => `^${form}`).join("|"),
  "u",
);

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

function beginsLine(at: number, read: ReadText): boolean {
  const before = read(lineStartOf(at, read), at)
    .replace(/\/\*.*?\*\//g, "")
    .trimEnd();
  return before === "" || before.endsWith("*/");
}

function isStoryCloser(keyword: SyntaxNodeLike): boolean {
  let closed = keyword.parent;
  while (closed && DELIMITER.test(closed.name)) closed = closed.parent;
  return !!closed && (STORY_CLOSERS.test(closed.name) || closed.name === "LuauStrayUntilStatement");
}

const inFunction = (node: SyntaxNodeLike): boolean => {
  for (let at = node.parent; at; at = at.parent) if (at.name === "LuauFunctionBody") return true;
  return false;
};

const asName = (text: string): string => "_".repeat(text.length);

const withStoryValuesNamed =
  (node: SyntaxNodeLike, read: ReadText): ReadText =>
  (from, to) => {
    let text = read(from, to).replace(TARGET, asName);
    if (!text.includes("|")) return text;
    treeOf(node as SyntaxNode).iterate({
      from,
      to,
      enter: (inner) => {
        if (!ALTERNATOR.test(inner.name) || inner.from < from) return undefined;
        const start = inner.from - from;
        const end = inner.to - from;
        text = text.slice(0, start) + text.slice(start, end).replace(/\S[^]*$/, asName) + text.slice(end);
        return false;
      },
    });
    return text;
  };

interface Value {
  to: number;
  broken: boolean;
}

const isOpen = (text: string): boolean =>
  [...text.matchAll(BRACKETS)].reduce((depth, [bracket]) => (bracket.length > 1 ? depth : depth + (/[([{`]/.test(bracket) ? 1 : -1)), 0) > 0;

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

function readHeldValue(from: number, limit: number, read: ReadText): Header | null {
  const written = read(from, limit);
  if (isOpen(written)) return null;
  const value = readValue(from, limit, read);
  if (!isBlank(value.to, limit, read)) return { to: value.to, complete: value.to > from };
  return value.broken && (SENTENCE_END.test(written.trim()) || STORY_COMMENT_MARK.test(written)) ? { to: from, complete: false } : { to: limit, complete: true };
}

function conditionHeader(node: SyntaxNodeLike, from: number, closer: SyntaxNodeLike | null, read: ReadText): Header | null {
  const part = closer ? read(closer.from, closer.to) : undefined;
  const limit = closer?.from ?? lineEndOf(from, read);
  const value = readValue(from, limit, read);
  const whole = isBlank(value.to, limit, read) && !value.broken;
  if (closer) return { part, to: closer.to, complete: whole };
  const written = read(from, limit);
  if (isOpen(written) || /(?<!\w)(?:then|do)(?!\w)/.test(written)) return null;
  const isProse = !isBlank(value.to, limit, read) || (value.broken && SENTENCE_END.test(written.trim()));
  return isProse && node.to > from ? { to: from, complete: false } : null;
}

function forHeader(from: number, closer: SyntaxNodeLike | null, read: ReadText): Header | null {
  const limit = closer?.from ?? lineEndOf(from, read);
  const written = read(from, limit);
  const isLoop = LOOP_VARIABLES.test(written);
  if (closer) return { part: "do", to: closer.to, complete: isLoop };
  if (isOpen(written) || (LOOP_VARIABLES_BEGUN.test(written) && !SENTENCE_END.test(written.trim().replace(/,$/, "")))) return null;
  if (!isLoop) return { to: from, complete: false };
  let at = from + LOOP_VARIABLES.exec(written)![0].length;
  for (;;) {
    const value = readValue(at, limit, read);
    const comma = /^\s*,/.exec(read(value.to, limit));
    if (!comma) return isBlank(value.to, limit, read) ? null : { to: from, complete: false };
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
      return conditionHeader(node, keyword.to, headerCloser(node), readNamed);
    case "for":
    case "while": {
      const closer = headerCloser(node);
      if (closer && closer.from > lineTo) return null;
      return name === "for" ? forHeader(keyword.to, closer, readNamed) : conditionHeader(node, keyword.to, closer, readNamed);
    }
    case "until":
    case "match":
    case "plural":
      return readHeldValue(keyword.to, lineTo, readNamed);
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
      return { to: label?.to ?? keyword.to, complete: true };
    }
    case "label": {
      const place = getDescendent("LabelDeclarationName", node);
      return { part: place && read(place.from, place.to), to: place?.to ?? keyword.to, complete: place !== undefined };
    }
    default:
      return { to: keyword.to, complete: true };
  }
}

const VALUE_LINES: ReadonlySet<string> = new Set(["until", "match", "plural"]);

function closesOnLine(node: SyntaxNodeLike, lineTo: number): boolean {
  const end = findChildByName(node, `${node.name}_end`);
  if (end && end.from < end.to) return end.from < lineTo;
  const content = findChildByName(node, `${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (LOOP_BODIES.has(child.name) && closesOnLine(child, lineTo)) return true;
  }
  return false;
}

function readsAsProse(header: Header, rest: string, text: string): boolean {
  if (!header.complete) return true;
  if (header.part === "then" || header.part === "do") return false;
  if (!/^[\s;)\]}]/.test(rest)) return true;
  return /^\p{Ll}/u.test(text) && !CODE_AFTER.test(text);
}

function readText(node: SyntaxNodeLike, read: ReadText): KeywordLine | null {
  const word = TEXT_FIRST_WORD.exec(read(node.from, node.to));
  if (!word || (node.from > 0 && !/[\r\n]/.test(read(node.from - 1, node.from)))) return null;
  const keyword = word[1]!;
  const from = node.from + word[0].length - keyword.length;
  const written = read(from, lineEndOf(from, read)).replace(TRAILING_COMMENT, "").trimEnd();
  const to = from + written.length;
  const text = written.slice(keyword.length).trimStart();
  return { keyword, from, to, rest: { from: to - text.length, to, text }, is: "prose", opens: false };
}

export function readKeywordLine(node: SyntaxNodeLike, read: ReadText): KeywordLine | null {
  if (TEXT_LINES.has(node.name)) return readText(node, read);
  const isCloser = node.name === "LuauEndKeyword" || node.name === "LuauUntilKeyword";
  const holder = isCloser ? node : (findChildByName(node, `${node.name}_begin`) ?? node);
  const keyword = isCloser ? node : findFrom(holder, (inner) => HEADER_KEYWORDS.has(inner.name));
  if (!keyword || !beginsLine(keyword.from, read)) return null;
  if (inFunction(node) || (isCloser && !isStoryCloser(node))) return null;
  const name = read(keyword.from, keyword.to);
  const header = headerOf(node, keyword, name, read);
  if (!header) return null;
  const lineTo = lineEndOf(header.to, read);
  const rest = read(header.to, lineTo);
  if (rest.trim() === "" || startsStoryComment(rest) || (VALUE_LINES.has(name) && header.complete && LUAU_COMMENT.test(rest))) return null;
  const written = rest.replace(TRAILING_COMMENT, "").trimEnd();
  const text = written.trimStart();
  const to = header.to + written.length;
  const line = {
    keyword: name,
    ...(header.part !== undefined ? { part: header.part } : {}),
    from: keyword.from,
    to,
    rest: { from: to - text.length, to, text },
  };
  const holdsCloser = CLOSER_WORD.test(text);
  const isBlock = BLOCK_OPENERS.has(node.name);
  if (VALUE_LINES.has(name) && STORY_COMMENT_MARK.test(read(keyword.to, lineTo))) return { ...line, is: "note", opens: isBlock };
  if (name === "else" && ELSE_IF.test(text)) return { ...line, is: "elseif", opens: true };
  if (FOREIGN_COMMENT.test(text)) return { ...line, is: "comment", opens: false };
  const isWhole = isBlock && closesOnLine(node, lineTo);
  if (!isWhole && readsAsProse(header, rest, text)) return { ...line, is: "prose", opens: isBlock };
  return { ...line, is: isBlock && (holdsCloser || text.startsWith("|")) ? "block" : "text", opens: isBlock && holdsCloser && !isWhole };
}

export function holdsOpenKeywordLine(block: SyntaxNode, read: ReadText): boolean {
  const cursor = block.cursor();
  do {
    if (HEADED_LINES.has(cursor.name) && readKeywordLine(cursor.node, read)?.opens) return true;
  } while (cursor.next() && cursor.from < block.to);
  return false;
}
