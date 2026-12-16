import { type SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { ErrorType, type SourceMetadata } from "../../../runtime/Error";
import type { InkDiagnostic } from "../../classes/annotators/CompilationAnnotator";
import type { LowerContext } from "../context";
import { findChildByName } from "./alternatorArms";
import { UNREAD_TOKENS } from "../../utils/unreadTokens";
import { DEFINE_MEMBERS } from "../../utils/defineStatement";
import { nodeNameSet } from "../../utils/nodeNameSet";
import { defineBody, defineHeader, isConfigDefineKind, isWithDefine, OWN_KEYWORD_KINDS } from "../../utils/defineParts";
import { blockIsClosed } from "./structBodyEntries";

const SEPARATORS = nodeNameSet(["LuauCommaSeparator", "LuauSemicolonSeparator"]);

const TRIVIA = new Set([
  "Newline",
  "Whitespace",
  "OptionalWhitespace",
  "ExtraWhitespace",
  "RequiredWhitespace",
]);

export function isTrivia(node: { readonly name: string }): boolean {
  return TRIVIA.has(node.name) || node.name.includes("Comment");
}

export function makeSource(
  from: number,
  to: number,
  ctx: LowerContext,
): SourceMetadata {
  return {
    fileName: null,
    filePath: ctx.filePath ?? null,
    startLineNumber: ctx.lineNumber(from) + 1,
    endLineNumber: ctx.lineNumber(to) + 1,
    startCharacterNumber: ctx.characterNumber(from) + 1,
    endCharacterNumber: ctx.characterNumber(to) + 1,
  };
}

export function lineTextSpan(
  from: number,
  limit: number,
  ctx: Pick<LowerContext, "read">,
): { from: number; to: number; text: string } | null {
  const text = ctx.read(from, limit);
  const start = text.search(/\S/);
  if (start < 0) return null;
  const lineBreak = text.slice(start).search(/[\r\n]/);
  const lineText =
    lineBreak < 0 ? text.slice(start) : text.slice(start, start + lineBreak);
  const trimmed = lineText.trimEnd();
  return {
    from: from + start,
    to: from + start + trimmed.length,
    text: trimmed,
  };
}


const VOWELS: ReadonlySet<string> = new Set(["a", "e", "i", "o", "u"]);

export function capitalizedArticle(word: string): string {
  return VOWELS.has(word.charAt(0).toLowerCase()) ? "An" : "A";
}

const BRACE_HEADER = "`define KIND.NAME [as PARENT] {`";
const BRACE_FORM = "`define KIND.NAME [as PARENT] { … }`";
const NAME_RULE =
  "Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters (`mia@night`).";

type DefineError = (message: string, from: number, to: number) => InkDiagnostic;

export function validateDefineStructure(
  node: SyntaxNode,
  ctx: LowerContext,
): InkDiagnostic[] {
  const headerLine = lineTextSpan(node.from, node.to, ctx);
  if (!headerLine) return [];
  const error: DefineError = (message, from, to) => ({
    message,
    severity: ErrorType.Error,
    source: makeSource(from, to, ctx),
  });
  const onHeaderLine = (pos: number) =>
    ctx.lineNumber(pos) === ctx.lineNumber(headerLine.from);

  const content = findChildByName(node, "LuauDefine_content");
  const namedHeader = defineHeader(node);
  const headerName = namedHeader ? getDescendent("LuauDefineName", namedHeader) : null;
  const headerKind = namedHeader ? getDescendent("LuauDefineKindName", namedHeader) : null;
  const namedAs = !!headerName && !headerKind && ctx.read(headerName.from, headerName.to) === "as";
  if (!headerName || namedAs) {
    let first = unreadHeaderToken(node) ?? content?.firstChild ?? null;
    while (first && isTrivia(first)) first = first.nextSibling;
    const token =
      !namedAs && first && first.name !== "LuauDefineBody" && onHeaderLine(first.from)
        ? lineTextSpan(first.from, first.to, ctx)
        : null;
    if (token) {
      return [
        error(
          `\`${token.text}\` cannot be a define name. ${NAME_RULE}`,
          token.from,
          token.to,
        ),
      ];
    }
    return [
      error(
        `This define has no name: ${BRACE_FORM}.`,
        headerLine.from,
        headerLine.to,
      ),
    ];
  }
  if (!isWithDefine(node)) {
    const withWord = withWordOnHeaderLine(content, ctx, onHeaderLine);
    if (namedHeader && withWord) {
      return validateUnreadWithHeader(node, ctx, headerLine, error, onHeaderLine, namedHeader, withWord);
    }
    return validateBraceDefine(node, ctx, headerLine, error, onHeaderLine);
  }

  const begin = findChildByName(node, "LuauDefine_begin");
  const header = begin
    ? (getDescendent("LuauDefineNameAndInheritance", begin) ?? null)
    : null;
  const endNode = findChildByName(node, "LuauDefine_end");
  const hasEnd = !!endNode && !!getDescendent("LuauEndKeyword", endNode);
  const diagnostics: InkDiagnostic[] = [];
  const parentNode = header ? getDescendent("LuauDefineParentName", header) : null;
  const parentType = parentNode ? ctx.read(parentNode.from, parentNode.to).trim() : "";
  const nameNode = header ? getDescendent("LuauDefineName", header) : null;
  const withKeyword = begin ? getDescendent("LuauWithKeyword", begin) : null;
  if (header && withKeyword && getDescendent("LuauDefineKindName", header)) {
    return [
      error(
        `A define that names its kind takes its body in braces: ${BRACE_FORM}.`,
        withKeyword.from,
        withKeyword.to,
      ),
    ];
  }
  if (
    nameNode &&
    parentNode &&
    header &&
    getDescendent("LuauInheritanceMissingAs", header)
  ) {
    const name = ctx.read(nameNode.from, nameNode.to);
    diagnostics.push(
      error(
        `This define header is missing \`as\` between \`${name}\` and \`${parentType}\`: \`define ${name} as ${parentType} with\`.`,
        nameNode.from,
        parentNode.to,
      ),
    );
  }
  let rest = header ? (content?.firstChild ?? null) : null;
  while (rest && isTrivia(rest)) rest = rest.nextSibling;
  if (
    header &&
    rest &&
    onHeaderLine(rest.from) &&
    UNREAD_TOKENS.has(rest.name)
  ) {
    const readable = lineTextSpan(headerLine.from, header.to, ctx) ?? headerLine;
    return [
      ...diagnostics,
      error(
        `This define cannot be read past \`${readable.text}\`.`,
        readable.from,
        readable.to,
      ),
    ];
  }

  const kindError = structKeywordKind(parentNode ?? null, ctx, error, true);
  if (kindError) diagnostics.push(kindError);
  if (!hasEnd) diagnostics.push(error(MISSING_END, headerLine.from, headerLine.to));
  if (!content || !header) return diagnostics;

  let child = content.firstChild;
  while (child && isTrivia(child)) child = child.nextSibling;
  if (!child) return diagnostics;
  const separator = SEPARATORS.has(child.name)
    ? lineTextSpan(child.from, child.to, ctx)
    : null;
  if (separator && onHeaderLine(separator.from)) {
    diagnostics.push(
      error(
        `Unexpected \`${separator.text}\` after \`with\` in the define header. Remove it.`,
        separator.from,
        separator.to,
      ),
    );
    return diagnostics;
  }
  const afterWith = DEFINE_MEMBERS.has(child.name)
    ? null
    : lineTextSpan(child.from, content.to, ctx);
  if (afterWith && onHeaderLine(afterWith.from)) {
    diagnostics.push(
      error(
        `Unexpected \`${afterWith.text}\` after \`with\` in the define header.`,
        afterWith.from,
        afterWith.to,
      ),
    );
  }
  return diagnostics;
}

function structKeywordKind(
  node: SyntaxNode | null,
  ctx: LowerContext,
  error: DefineError,
  withForm: boolean,
): InkDiagnostic | null {
  if (!node) return null;
  const type = ctx.read(node.from, node.to).trim();
  if (OWN_KEYWORD_KINDS.has(type)) {
    return error(
      `${capitalizedArticle(type)} ${type} is declared with its own keyword: \`${type} NAME { … }\`.`,
      node.from,
      node.to,
    );
  }
  if (withForm && isConfigDefineKind(type)) {
    return error(
      `${capitalizedArticle(type)} ${type} is declared as \`define ${type}.NAME { … }\`.`,
      node.from,
      node.to,
    );
  }
  return null;
}

function withWordOnHeaderLine(
  content: SyntaxNode | null,
  ctx: LowerContext,
  onHeaderLine: (pos: number) => boolean,
): SyntaxNode | null {
  for (let child = content?.firstChild ?? null; child && onHeaderLine(child.from); child = child.nextSibling) {
    if (child.name === "LuauDefineBody") return null;
    if (!isTrivia(child) && ctx.read(child.from, child.to) === "with") return child;
  }
  return null;
}

const MISSING_END =
  "Define is missing its closing `end` keyword. Without it, every line up to the next `scene`, `branch` or the end of the file is read as part of this define.";

function validateUnreadWithHeader(
  node: SyntaxNode,
  ctx: LowerContext,
  headerLine: { from: number; to: number; text: string },
  error: DefineError,
  onHeaderLine: (pos: number) => boolean,
  header: SyntaxNode,
  withWord: SyntaxNode,
): InkDiagnostic[] {
  const content = findChildByName(node, "LuauDefine_content");
  const endNode = findChildByName(node, "LuauDefine_end");
  const hasEnd = !!endNode && !!getDescendent("LuauEndKeyword", endNode);
  let first = content?.firstChild ?? null;
  let comment: SyntaxNode | null = null;
  while (first && isTrivia(first)) {
    if (!TRIVIA.has(first.name)) comment = first;
    first = first.nextSibling;
  }
  if (first && onHeaderLine(first.from) && UNREAD_TOKENS.has(first.name) && first.from === header.to) {
    const readable = lineTextSpan(headerLine.from, header.to, ctx) ?? headerLine;
    return [error(`This define header cannot be read past \`${readable.text}\`. ${NAME_RULE}`, readable.from, readable.to)];
  }
  const diagnostics: InkDiagnostic[] = [];
  const kindError = structKeywordKind(getDescendent("LuauDefineParentName", header) ?? null, ctx, error, true);
  if (kindError) diagnostics.push(kindError);
  if (!hasEnd) diagnostics.push(error(MISSING_END, headerLine.from, headerLine.to));
  if (!first) return diagnostics;
  for (let sibling: SyntaxNode | null = first; sibling && sibling.from < withWord.from; sibling = sibling.nextSibling) {
    if (isTrivia(sibling) && !TRIVIA.has(sibling.name)) comment = sibling;
  }
  const commentText = comment && onHeaderLine(comment.from) ? lineTextSpan(comment.from, comment.to, ctx) : null;
  const asWord = first.resolveInner(first.from, 1);
  const parent =
    asWord.from === first.from && ctx.read(asWord.from, asWord.to) === "as"
      ? lineTextSpan(asWord.to, withWord.from, ctx)
      : null;
  if (commentText) {
    diagnostics.push(
      error(
        `The comment \`${commentText.text}\` before \`with\` stops this define header from being read. Move the comment after \`with\`.`,
        commentText.from,
        commentText.to,
      ),
    );
  } else if (parent) {
    diagnostics.push(error(`\`${parent.text}\` cannot be an \`as\` parent. ${NAME_RULE}`, parent.from, parent.to));
  } else {
    const unexpected = lineTextSpan(first.from, withWord.to, ctx);
    if (unexpected) diagnostics.push(error(`Unexpected \`${unexpected.text}\` in the define header.`, unexpected.from, unexpected.to));
  }
  return diagnostics;
}

function unreadHeaderToken(define: SyntaxNode): SyntaxNode | null {
  const begin = findChildByName(define, "LuauDefine_begin");
  const unread = begin ? getDescendent("LuauDefineUnreadHeader", begin) : null;
  return unread ? unread.resolveInner(unread.from, 1) : null;
}

function firstCommentFrom(define: SyntaxNode, from: number, to: number): number | null {
  const cursor = define.cursor();
  do {
    if (cursor.from >= to) return null;
    if (cursor.from >= from && isTrivia(cursor.node) && !TRIVIA.has(cursor.name)) return cursor.from;
  } while (cursor.next());
  return null;
}

function validateBraceDefine(
  node: SyntaxNode,
  ctx: LowerContext,
  headerLine: { from: number; to: number; text: string },
  error: DefineError,
  onHeaderLine: (pos: number) => boolean,
): InkDiagnostic[] {
  const header = defineHeader(node);
  const body = defineBody(node);
  const content = findChildByName(node, "LuauDefine_content");
  let first = unreadHeaderToken(node);
  if (!first) {
    first = content?.firstChild ?? null;
    while (first && first.name !== "LuauDefineBody" && isTrivia(first)) first = first.nextSibling;
  }
  if (header && first && first.name !== "LuauDefineBody" && onHeaderLine(first.from)) {
    const asWord = first.resolveInner(first.from, 1);
    let opener: SyntaxNode | null = body;
    for (let next = first.nextSibling; !opener && next; next = next.nextSibling) {
      if (next.name === "LuauTable") opener = next;
    }
    const bodyFrom = opener && onHeaderLine(opener.from) ? opener.from : headerLine.to;
    const startsWithAs = asWord.from === first.from && ctx.read(asWord.from, asWord.to) === "as";
    const parent = startsWithAs
      ? lineTextSpan(asWord.to, firstCommentFrom(node, asWord.to, bodyFrom) ?? bodyFrom, ctx)
      : null;
    let commented = false;
    for (let next = header.nextSibling; next; next = next.nextSibling) {
      if (isTrivia(next) && !TRIVIA.has(next.name)) commented = true;
    }
    if (parent && !commented) {
      return [error(`\`${parent.text}\` cannot be an \`as\` parent. ${NAME_RULE}`, parent.from, parent.to)];
    }
    const readable = lineTextSpan(headerLine.from, first.from, ctx) ?? headerLine;
    return [
      error(
        `This define header cannot be read past \`${readable.text}\`. A define header is ${BRACE_HEADER} or \`define NAME {\`, and its body goes inside the braces. ${NAME_RULE}`,
        readable.from,
        readable.to,
      ),
    ];
  }
  const diagnostics: InkDiagnostic[] = [];
  const kindNode = header ? getDescendent("LuauDefineKindName", header) ?? null : null;
  const parentNode = header ? getDescendent("LuauDefineParentName", header) ?? null : null;
  const nameNode = header ? getDescendent("LuauDefineName", header) ?? null : null;
  if (!body) {
    if (first?.name === "LuauTable") {
      return [error(`A define's \`{\` goes at the end of its header line: ${BRACE_HEADER}.`, first.from, first.from + 1)];
    }
    return [error(`A define's body goes in braces: ${BRACE_FORM}.`, headerLine.from, headerLine.to)];
  }
  const kindError = structKeywordKind(kindNode, ctx, error, false) ?? structKeywordKind(parentNode, ctx, error, false);
  if (kindError) diagnostics.push(kindError);
  if (parentNode && !kindNode && nameNode) {
    diagnostics.push(
      error(
        `A define with an \`as\` parent names its kind before its name: ${BRACE_FORM}.`,
        nameNode.from,
        parentNode.to,
      ),
    );
  }
  if (!blockIsClosed(body)) {
    diagnostics.push(
      error(
        `This define is missing its closing \`}\`: ${BRACE_FORM}. Without it, every line up to the next \`scene\` or \`branch\`, or the end of the file, is read as part of this define.`,
        headerLine.from,
        headerLine.to,
      ),
    );
  }
  return diagnostics;
}
