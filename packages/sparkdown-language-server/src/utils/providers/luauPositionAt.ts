import GRAMMAR_DEFINITION from "@impower/sparkdown/language/sparkdown.language-grammar.json";
import { COMMENT, endKeywordOf, flowBlocksAround, isOneLineStorySet, nodeBefore, opensAlternator, parentInStatement, STORY_SETS, storyAlternatorArms } from "@impower/sparkdown/src/compiler/syntax";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { STREAM_BODIES } from "./addPropHelp";
import { insideString, NAME_BEFORE, stringPartNodeAt } from "./defineValueAt";
import { LuauStatementReader, type LuauBlock, type LuauCodeKind, type LuauToken } from "./luauStatementReader";

type Read = (from: number, to: number) => string;

export interface LuauPosition {
  typed: string;
  names: boolean;
  keywords: string[];
  continuing?: { names: boolean; keywords: string[] };
}

const LOGICAL_KEYWORDS = ["and", "or"];
const EXPRESSION_KEYWORDS = ["true", "false", "nil", "not", "function", "if"];
const LOOP_KEYWORDS = GRAMMAR_DEFINITION.variables.LUAU_LOOP_BLOCK_KEYWORDS;
const STATEMENT_KEYWORDS = [
  ...GRAMMAR_DEFINITION.variables.LUAU_LOCAL_DECLARATION_KEYWORDS,
  ...GRAMMAR_DEFINITION.variables.LUAU_FLOW_BLOCK_KEYWORDS,
  ...GRAMMAR_DEFINITION.variables.LUAU_RETURN_KEYWORDS,
];
const TOP_LEVEL_OR_FUNCTION_KEYWORDS = new Set(["const", "function", "return"]);
const MARKED_STATEMENT_KEYWORDS = STATEMENT_KEYWORDS.filter((keyword) => !TOP_LEVEL_OR_FUNCTION_KEYWORDS.has(keyword));

const SPARKDOWN_COMMENT_NODE = /^Sparkdown(?:Line|Inline|Block)Comment$/;
const COMMENT_CLOSER_NODE = /CommentClose$/;
const INTERPOLATION_NODE =
  /^Luau(?:(?:SparkdownExplicit)?InterpolatedStringExpression|(?:DoubleQuoted|Backtick)StringInterpolation|(?:DoubleQuoted|Backtick)?FunctionCallShorthand|StoryTextInterpolation)$/;
const VALUE_NODE =
  /^Luau(?:(?:DoubleQuoted|SingleQuoted|Interpolated|Multiline)String|ElementContentStringInterpolated|RegexLiteral|StoryTextLiteral|(?:SparkdownExplicit)?DivertTargetLiteral)$/;
const TYPE_NODE =
  /^Luau(?:SparkdownExplicit)?(?:TypeAnnotationOperation|TypeAnnotationMissingType|TypeCastOperation|FunctionReturnType|GenericsDeclaration|GenericsInstantiation|DataTypeDeclaration)$/;
const ALTERNATOR_NODE = /^Luau\w*Alternator(?:Block|LineStart)$/;
const FUNCTION_NODE = /^Luau(?:FunctionDefinition|MethodDefinition|FunctionTypeDeclaration)$/;
const TYPE_DECLARATION_NODE = /^Luau(?:SparkdownExplicit)?DataTypeDeclaration$/;
const EXPRESSION_NODE = /^LuauSparkdownExplicitUntilCondition$/;
const LUAU_CODE = new Set<LuauCodeKind>(["code", "function", "method", "parameters", "group"]);
const PARENTHESES_NODE = /^(?:LuauParenthetical|LuauFunctionCallParameters|DivertArguments)$/;
const STORY_CONDITION_NODE = /^LuauSparkdownExplicit(?:If|Loop)Condition$/;
const STORY_HEADER_GAP_NODE =
  /^LuauSparkdown(?:(?:IfBlock|ElseifBlock|ForLoop|WhileLoop)_begin_c3|DoBlock_begin_c1)$/;
const STORY_ASSIGNMENT_NODE = /^LuauSparkdown(?:Reassignment|VariableDefinition)$/;
const STORY_ALTERNATOR_HEAD = /^\s*(?:match|plural)/;
const EMPTY_BRACES_NODE = /^(?:Punctuation|StringCharacter|UnquotedString)$/;
const LAYOUT_STRING_NODE = "LuauElementContentStringInterpolated";
const LAYOUT_PROP_NODE = "LuauSparklePropAttribute";
const LAYOUT_PARENTHESES_NODE = /^LuauSparkle(?:CallArguments|ValueParens)$/;
const LAYOUT_BLOCK_NODE = /^LuauSparkleBlock(?:If|Elseif|For|Match|Case)$/;
const LAYOUT_ENTRY_NODE = /^LuauSparkle(?:Element|BlockAssign|BlockElse)$/;
const LAYOUT_HEADER_PART_NODE = /(?:Condition|CaseValue|_begin)$/;
const STORY_CLOSED_BY_END_NODE = /^LuauSparkdown(?:IfBlock|DoBlock)$/;
const STORY_REPEAT_NODE = /^LuauSparkdown(?:Explicit)?RepeatLoop$/;
const STORY_CONTROL_NODE = /^LuauSparkdown(?:Explicit)?(?:IfBlock|ElseifBlock|ForLoop|WhileLoop|Loop)$/;

const TOKEN =
  /[\p{L}_][\p{L}\p{N}_]*(?:@[\p{L}\p{N}_]+)*|0[xXbB][0-9a-fA-F_]*|\d[\d_]*(?:\.(?!\.)[\d_]*)?(?:[eE][+-]?\d+)?|\.\d[\d_]*(?:[eE][+-]?\d+)?|\.\.\.|\.\.=|\.\.|::|->|[=~<>!]=|\/\/=|\/\/|[-+*/%^]=|[^\s]/gu;
const WORD = /^[\p{L}_]/u;
const WORD_PART = /^[\p{L}\p{N}_]/u;
const NUMBER = /^\.?\d/;
const TYPE_NAME_BEFORE = /^(?:export\s+)?type\s+[\p{L}_][\p{L}\p{N}_]*$/u;
const TYPE_NAME_DEFINED = /^\s*[=<]/;
const TYPE_CONTINUES = /(?:[=:|&,(<{]|->)$/;

interface Region {
  from: number;
  to: number;
  kind: LuauCodeKind;
  nameOnly?: boolean;
  codeEnd?: number;
}

const textStart = (node: SyntaxNode, read: Read) => {
  const text = read(node.from, node.to);
  return node.from + text.length - text.trimStart().length;
};

const textEnd = (node: SyntaxNode, read: Read) => node.from + read(node.from, node.to).trimEnd().length;

const isComment = (name: string) => COMMENT.test(name) || SPARKDOWN_COMMENT_NODE.test(name);

export const insideComment = (tree: Tree, offset: number, read: Read): boolean => {
  const comment = getStack(tree, offset, -1).findLast((node) => isComment(node.name));
  if (!comment || offset <= textStart(comment.node, read)) return false;
  if (COMMENT_CLOSER_NODE.test(comment.name)) return offset < textEnd(comment.node, read);
  const text = read(comment.from, comment.to).trim();
  const long = /^--\[(=*)\[/.exec(text);
  const closer = long ? `]${long[1]}]` : text.startsWith("/*") ? "*/" : undefined;
  return !closer || !text.endsWith(closer) || offset < textEnd(comment.node, read);
};

const groupAround = (node: SyntaxNode, closer: string, offset: number, read: Read): Region | undefined => {
  const from = textStart(node, read) + 1;
  const end = textEnd(node, read);
  const to = end > from && read(end - 1, end) === closer ? end - 1 : node.to;
  return offset >= from && offset <= to ? { from, to, kind: "group" } : undefined;
};

const storyStatementBefore = (tree: Tree, offset: number, lineFrom: number, read: Read): Region | undefined => {
  const wordFrom = offset - NAME_BEFORE.exec(read(lineFrom, offset))![0].length;
  const node = getStack(tree, wordFrom, -1)[0]?.node;
  if (!node) return undefined;
  const gap = read(node.from, node.to);
  if (gap.trim() || gap.includes("\n")) return undefined;
  let before = nodeBefore(node);
  for (let up = parentInStatement(node); !before && up?.from === node.from; up = parentInStatement(up)) {
    before = nodeBefore(up);
  }
  if (!before) return undefined;
  const to = Math.max(node.to, offset);
  if (STORY_ASSIGNMENT_NODE.test(before.name)) return { from: before.from, to, kind: "story" };
  if (!STORY_REPEAT_NODE.test(before.name)) return undefined;
  const from = textEnd(before, read) - "until".length;
  return read(from, from + "until".length) === "until" ? { from, to, kind: "story" } : undefined;
};

const storyAlternatorHead = (node: SyntaxNode, offset: number, read: Read): Region | undefined => {
  const from = node.from + STORY_ALTERNATOR_HEAD.exec(read(node.from, node.to))![0].length;
  if (offset <= from || read(from, offset).includes("\n")) return undefined;
  const end = node.getChild(`${node.name}_end`);
  if (end && offset > textStart(end, read)) return undefined;
  const arms = storyAlternatorArms(node);
  if (arms && offset > textStart(arms, read)) return undefined;
  return { from, to: offset, kind: "group", nameOnly: isOneLineStorySet(node) };
};

const layoutRegionAt = (stack: { node: SyntaxNode }[], offset: number, read: Read): Region | undefined => {
  for (const [index, { node }] of stack.entries()) {
    if (node.name === "LuauSparkleHandlerClosure") {
      const braces = groupAround(node, "}", offset, read);
      return braces && { ...braces, kind: "code" };
    }
    const value =
      node.name === "LuauSparklePropClosure"
        ? groupAround(node, "}", offset, read)
        : LAYOUT_PARENTHESES_NODE.test(node.name)
          ? groupAround(node, ")", offset, read)
          : undefined;
    if (value) return value;
    if (LAYOUT_ENTRY_NODE.test(node.name)) return undefined;
    if (LAYOUT_BLOCK_NODE.test(node.name)) {
      const from = textStart(node, read);
      const inHeader =
        stack.slice(0, index).some((part) => LAYOUT_HEADER_PART_NODE.test(part.node.name)) ||
        !read(from, offset).includes("\n");
      const to = Math.max(offset, stack[Math.max(0, index - 1)]!.node.to);
      return inHeader ? { from, to, kind: "header" } : undefined;
    }
  }
  return undefined;
};

const choiceSpaceAt = (stack: { node: SyntaxNode }[]): SyntaxNode | undefined => {
  const innermost = stack[0]?.node;
  return innermost?.name.endsWith("Whitespace") && stack.some(({ node }) => node.name === "Choice") ? innermost : undefined;
};

const unclosedCodeBefore = (tree: Tree, space: SyntaxNode, offset: number, read: Read): Region | undefined => {
  if (insideString(tree, space.from) || insideComment(tree, space.from, read)) return undefined;
  for (const { node } of getStack(tree, space.from, -1)) {
    const closer = INTERPOLATION_NODE.test(node.name) ? "}" : PARENTHESES_NODE.test(node.name) ? ")" : undefined;
    if (!closer || node.to !== space.from) continue;
    const region = groupAround(node, closer, space.from, read);
    if (region?.to === space.from) return { ...region, to: offset, codeEnd: space.from };
  }
  return undefined;
};

const inEmptyBraces = (tree: Tree, stack: { node: SyntaxNode }[], offset: number, read: Read): boolean => {
  const innermost = stack[0]!.node;
  if (!EMPTY_BRACES_NODE.test(innermost.name) || read(offset - 1, offset + 1) !== "{}") return false;
  const string = stringPartNodeAt(tree, offset)?.node.name;
  if (string && string !== "LuauStoryTextLiteral") return false;
  if (innermost.name === "Punctuation") return innermost.to === offset;
  const startsValue = read(innermost.from, offset).trim() === "{";
  return stack.some(({ node }) => node.name === LAYOUT_STRING_NODE || (startsValue && node.name === LAYOUT_PROP_NODE));
};

const regionAt = (
  tree: Tree,
  offset: number,
  lineFrom: number,
  read: Read,
  luauFile: boolean,
): Region | undefined => {
  const stack = getStack(tree, offset, -1);
  const innermost = stack[0]?.node;
  if (!innermost) return undefined;
  if (inEmptyBraces(tree, stack, offset, read)) return { from: offset, to: offset, kind: "group" };
  if (insideString(tree, offset)) return undefined;
  let region: Region | undefined;
  for (const [index, { node }] of stack.entries()) {
    const interpolation = INTERPOLATION_NODE.test(node.name) ? groupAround(node, "}", offset, read) : undefined;
    if (interpolation) {
      const owner = stack.slice(index).find((n) => n.name === "LuauDefine" || FUNCTION_NODE.test(n.name));
      return owner?.name === "LuauDefine" ? region : interpolation;
    }
    if (node.name === LAYOUT_STRING_NODE && groupAround(node, '"', offset, read)) return undefined;
    if (node.name === "LuauDefine") {
      return region?.kind === "function" || region?.kind === "method" ? region : undefined;
    }
    if (FUNCTION_NODE.test(node.name)) {
      region = { from: node.from, to: node.to, kind: node.name === "LuauMethodDefinition" ? "method" : "function" };
    } else if (node.name === "LuauSparkdownExplicitStatement") {
      const start = textStart(node, read);
      region = { from: read(start, start + 1) === "&" ? start + 1 : start, to: node.to, kind: "marked" };
    } else if (STORY_ASSIGNMENT_NODE.test(node.name) || TYPE_DECLARATION_NODE.test(node.name)) {
      region = { from: node.from, to: node.to, kind: "story" };
    } else if (node.name === "LuauStrayUntilStatement") {
      region = { from: textStart(node, read), to: node.to, kind: "story" };
    } else if (STORY_SETS.has(node.name)) {
      region = storyAlternatorHead(node, offset, read) ?? region;
    } else if (node.name === "LuauFunctionParameters") {
      const parentheses = groupAround(node, ")", offset, read);
      region = parentheses && { ...parentheses, kind: "parameters" };
    } else if (PARENTHESES_NODE.test(node.name)) {
      region ??= groupAround(node, ")", offset, read);
    } else if (EXPRESSION_NODE.test(node.name)) {
      region = { from: node.from, to: node.to, kind: "group" };
    } else if (STORY_CONDITION_NODE.test(node.name)) {
      const statement = stack.slice(index + 1).find((n) => STORY_CONTROL_NODE.test(n.name));
      if (statement) region = { from: statement.from, to: node.to, kind: "story" };
    } else if (STORY_HEADER_GAP_NODE.test(node.name)) {
      const statement = stack.slice(index + 1).find((n) => STORY_CONTROL_NODE.test(n.name));
      if (statement) region = { from: textStart(statement.node, read), to: node.to, kind: "header" };
    }
  }
  if (luauFile) return { from: 0, to: tree.length, kind: "code" };
  if (stack.some(({ node }) => STREAM_BODIES.has(node.name))) return layoutRegionAt(stack, offset, read) ?? region;
  const space = region ? undefined : choiceSpaceAt(stack);
  if (space) return unclosedCodeBefore(tree, space, offset, read);
  return region ?? storyStatementBefore(tree, offset, lineFrom, read);
};

const trailingComment = (node: SyntaxNode, read: Read): SyntaxNode | undefined => {
  let comment: SyntaxNode | undefined;
  for (let child = node.lastChild; child; child = child.prevSibling) {
    if (isComment(child.name)) comment = child;
    else if (read(child.from, child.to).trim()) return comment ?? trailingComment(child, read);
  }
  return comment;
};

const tokensIn = (tree: Tree, region: Region, offset: number, wordFrom: number, read: Read): LuauToken[] => {
  const tokens: LuauToken[] = [];
  const alternators = new Map<number, "alternator" | "lineAlternator">();
  let at = region.from;
  let lineBreak = false;
  const push = (text: string, from: number, kind: LuauToken["kind"]) => {
    tokens.push({ text, from, to: from + text.length, kind, lineBreak });
    lineBreak = false;
  };
  const lex = (from: number, to: number) => {
    const text = read(from, to);
    let end = 0;
    for (const match of text.matchAll(TOKEN)) {
      lineBreak ||= text.slice(end, match.index).includes("\n");
      end = match.index + match[0].length;
      const start = from + match.index;
      if (start === wordFrom && start < offset) continue;
      const kind = WORD.test(match[0]) ? "word" : NUMBER.test(match[0]) ? "number" : "symbol";
      push(match[0], start, alternators.get(start) ?? kind);
    }
    lineBreak ||= text.slice(end).includes("\n");
  };
  const readWhole = (node: SyntaxNode, kind: LuauToken["kind"] | undefined) => {
    const from = Math.max(at, textStart(node, read));
    const comment = kind === "type" ? trailingComment(node, read) : undefined;
    const end = comment ? node.from + read(node.from, comment.from).trimEnd().length : textEnd(node, read);
    const to = Math.max(from, end);
    lex(at, from);
    if (kind) push(read(from, to), from, kind);
    lineBreak ||= read(kind ? to : from, node.to).includes("\n");
    at = Math.max(from, node.to);
  };
  tree.iterate({
    from: region.from,
    to: region.to,
    enter: (ref) => {
      const { name, from, to } = ref;
      if (to <= at || from >= region.to) return false;
      if (from < region.from) return true;
      const kind = VALUE_NODE.test(name) ? "value" : TYPE_NODE.test(name) ? "type" : undefined;
      if (kind || isComment(name)) {
        readWhole(ref.node, kind);
        return false;
      }
      if (ALTERNATOR_NODE.test(name) && opensAlternator(ref.node)) {
        if (offset <= from || (region.codeEnd ?? offset) > to) {
          readWhole(ref.node, "value");
          return false;
        }
        alternators.set(textStart(ref.node, read), name.endsWith("LineStart") ? "lineAlternator" : "alternator");
      }
      return true;
    },
  });
  if (at < region.to) lex(at, region.to);
  return tokens;
};

export const branchKeywordsBefore = (next: "else" | "elseif" | undefined): string[] =>
  next === "elseif" ? [] : next === "else" ? ["elseif"] : ["elseif", "else"];

const surroundingBlockIsOpen = (tree: Tree, offset: number, read: Read): boolean => {
  const stack = getStack(tree, offset, -1);
  if (stack.some((node) => node.name === "LuauDefine")) return false;
  const unclosed = (node: SyntaxNode) => {
    const end = node.getChild(`${node.name}_end`);
    return !end || !read(end.from, end.to).trim().startsWith("end");
  };
  if (stack.some((node) => STORY_CLOSED_BY_END_NODE.test(node.name) && unclosed(node.node))) return true;
  return flowBlocksAround(tree.resolveInner(offset, -1)).some((block) => !endKeywordOf(block));
};

const closingKeywords = (blocks: LuauBlock[], surroundingIsOpen: () => boolean): string[] => {
  const innermost = blocks[0];
  const branches =
    innermost?.owner === "if" && innermost.branch === "then" ? branchKeywordsBefore(innermost.nextBranch) : [];
  for (const block of blocks) {
    if (block.owner === "file") return surroundingIsOpen() ? [...branches, "end"] : branches;
    if (!block.closed) return [...branches, block.owner === "repeat" ? "until" : "end"];
    if (block.owner === "repeat") break;
  }
  return branches;
};

const loopKeywords = (blocks: LuauBlock[]): string[] => {
  const nearest = blocks.find(({ owner }) => owner === "loop" || owner === "repeat" || owner === "function");
  return nearest && nearest.owner !== "function" ? LOOP_KEYWORDS : [];
};

const fittingAt = (
  tree: Tree,
  offset: number,
  lineFrom: number,
  read: Read,
  luauFile: boolean,
): LuauPosition | undefined => {
  const region = regionAt(tree, offset, lineFrom, read, luauFile);
  if (!region) return undefined;
  const typed = NAME_BEFORE.exec(read(Math.max(lineFrom, region.from), offset))![0];
  const wordFrom = offset - typed.length;
  const offer = (names: boolean, keywords: string[]): LuauPosition => ({ typed, names, keywords });
  const nothing = offer(false, []);
  if (typed && (NUMBER.test(typed) || WORD_PART.test(read(offset, offset + 1)))) return nothing;

  const tokens = tokensIn(tree, region, offset, wordFrom, read);
  const before = tokens.filter((token) => token.to <= wordFrom);
  const after = tokens.slice(before.length);
  const last = before.at(-1);
  if (region.kind === "function" && !last) {
    return STATEMENT_KEYWORDS.includes(typed) ? offer(false, STATEMENT_KEYWORDS) : undefined;
  }

  const reader = new LuauStatementReader(region.kind);
  before.forEach((token, index) => reader.read(token, before[index + 1]));
  reader.closeFinishedIfExpressions();
  const { slot, top, block } = reader;
  const { hasValue, last: endsBlock } = block;
  const inStory = (region.kind === "story" || region.kind === "header") && block.owner === "file";
  if (region.kind === "header" && !inStory) return undefined;

  if (after[0] && after[0].from < offset) {
    if (TYPE_NAME_BEFORE.test(read(after[0].from, offset)) && !TYPE_NAME_DEFINED.test(read(offset, after[0].to))) {
      return offer(false, ["function"]);
    }
    const inType = after[0].kind === "type" && (slot !== "operator" || after[0].text.startsWith("::"));
    return inType ? nothing : undefined;
  }
  if (last?.kind === "type" && (last.to === offset || TYPE_CONTINUES.test(last.text))) {
    return slot === "operator" && !last.text.startsWith("::") ? undefined : nothing;
  }
  if (slot === "member" || slot === "divert") return undefined;
  const complete = slot === "operator" || slot === "afterLocalName" || slot === "afterLoopName";
  if (complete && !typed && last?.to === offset) return nothing;
  const newLine = !!last && read(last.to, offset).includes("\n");
  const next = after[0]?.lineBreak ? undefined : after[0];

  if (region.nameOnly && top.kind === "group" && !top.closer) return offer(slot === "operand", []);
  if (slot === "beforeArms") return nothing;
  if (last?.kind === "alternator" || last?.kind === "lineAlternator") {
    return newLine ? nothing : offer(true, last.kind === "lineAlternator" ? EXPRESSION_KEYWORDS : []);
  }

  const asOrdinaryName = (): LuauPosition | undefined => {
    if (slot === "operand") return offer(true, EXPRESSION_KEYWORDS);
    if (last?.text === "type" && !newLine && slot === "operator" && top.kind === "block" && !hasValue) {
      return offer(false, ["function"]);
    }
    if (slot === "localName") return next && !(typed && next.kind === "word") ? nothing : offer(false, ["function"]);
    if (slot === "loopName") return nothing;
    if (slot === "afterLoopName") return next?.kind === "symbol" ? nothing : offer(false, ["in"]);
    if (slot === "operator") {
      switch (top.kind) {
        case "group":
          return offer(false, LOGICAL_KEYWORDS);
        case "alternator":
          return offer(false, [...LOGICAL_KEYWORDS, "end"]);
        case "ifExpression":
          if (top.phase === "condition") return offer(false, [...LOGICAL_KEYWORDS, "then"]);
          return typed === "else" ? nothing : offer(false, [...LOGICAL_KEYWORDS, "elseif", "else"]);
        case "header":
          if (newLine && before[0]?.text === "match") return undefined;
          if (top.phase === "condition") {
            return offer(false, [...LOGICAL_KEYWORDS, top.block.owner === "if" ? "then" : "do"]);
          }
          return top.phase === "iterator" || top.commas > 0 ? offer(false, ["do"]) : nothing;
      }
    }
    if (inStory && slot !== "returnValue") {
      return slot === "operator" && !newLine && hasValue ? offer(false, LOGICAL_KEYWORDS) : undefined;
    }

    const enclosing = reader.blocks.map((frame) => ({ frame, branch: frame.branch }));
    for (const { frame } of enclosing) frame.nextBranch = undefined;
    after.forEach((token, index) => reader.read(token, after[index + 1]));
    const blocks = enclosing.map(({ frame, branch }) => ({ ...frame, branch }));
    const closing = closingKeywords(blocks, () => blocks.length > 1 && !luauFile && surroundingBlockIsOpen(tree, offset, read));
    const inFunction = region.kind !== "marked" || blocks.some(({ owner }) => owner === "function");
    const starting = [
      ...(inFunction ? STATEMENT_KEYWORDS : MARKED_STATEMENT_KEYWORDS),
      ...loopKeywords(blocks),
      ...closing,
    ];

    if (slot === "returnValue") return offer(true, [...EXPRESSION_KEYWORDS, ...closing]);
    const finished = (position: LuauPosition, continuing: string[]): LuauPosition => ({
      ...position,
      continuing: { names: false, keywords: continuing },
    });
    const newStatement = () => finished(endsBlock && closing.includes("else") ? offer(false, closing) : offer(true, starting), []);
    if (slot === "statement" || slot === "last") return newStatement();
    if (slot === "afterLocalName") return newLine ? newStatement() : nothing;
    if (slot !== "operator") return nothing;
    if (newLine) return newStatement();
    const logical = hasValue ? LOGICAL_KEYWORDS : [];
    return finished(endsBlock ? offer(false, [...logical, ...closing]) : offer(true, [...logical, ...starting]), logical);
  };

  const { afterValueHead } = reader;
  const ordinary = asOrdinaryName();
  if (!ordinary || !afterValueHead || newLine) return ordinary;
  const { continuing } = ordinary;
  return { ...ordinary, names: true, ...(continuing && { continuing: { ...continuing, names: true } }) };
};

export const isLuauCodeAt = (tree: Tree, offset: number, lineFrom: number, read: Read, luauFile: boolean): boolean => {
  const region = regionAt(tree, offset, lineFrom, read, luauFile);
  return !!region && (LUAU_CODE.has(region.kind) || !!fittingAt(tree, offset, lineFrom, read, luauFile));
};

export const luauPositionAt = (
  tree: Tree,
  offset: number,
  lineFrom: number,
  read: Read,
  luauFile: boolean,
): LuauPosition | undefined => {
  const position = fittingAt(tree, offset, lineFrom, read, luauFile);
  if (!position?.keywords.includes(position.typed)) return position;
  const { typed, names, keywords } = position;
  if (read(offset, offset + 1) === "(") return { typed, names: false, keywords: [] };
  return { typed, names, keywords: keywords.filter((keyword) => keyword.startsWith(typed)) };
};
