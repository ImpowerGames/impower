import { type SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { ErrorType, type SourceMetadata } from "../../../runtime/Error";
import type { InkDiagnostic } from "../../classes/annotators/CompilationAnnotator";
import type { LowerContext } from "../context";
import { findChildByName } from "./alternatorArms";
import { UNREAD_TOKENS } from "../../utils/unreadTokens";
import { DEFINE_MEMBERS } from "../../utils/defineStatement";
import { nodeNameSet } from "../../utils/nodeNameSet";

const SEPARATORS = nodeNameSet(["LuauCommaSeparator", "LuauSemicolonSeparator"]);

const TRIVIA = new Set([
  "Newline",
  "Whitespace",
  "OptionalWhitespace",
  "ExtraWhitespace",
  "RequiredWhitespace",
]);

export function isTrivia(node: SyntaxNode): boolean {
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
  ctx: LowerContext,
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

const STRUCT_KEYWORD_TYPES: ReadonlySet<string> = new Set([
  "style",
  "animation",
  "theme",
  "framing",
  "morph",
  "stream",
  "layout",
  "component",
  "screen",
]);

const WITH_FORM = "`define hero as character with` … `end`";
const NAME_RULE =
  "Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters (`mia@night`).";

export function validateDefineStructure(
  node: SyntaxNode,
  ctx: LowerContext,
): InkDiagnostic[] {
  const headerLine = lineTextSpan(node.from, node.to, ctx);
  if (!headerLine) return [];
  const error = (message: string, from: number, to: number): InkDiagnostic => ({
    message,
    severity: ErrorType.Error,
    source: makeSource(from, to, ctx),
  });
  const onHeaderLine = (pos: number) =>
    ctx.lineNumber(pos) === ctx.lineNumber(headerLine.from);

  const content = findChildByName(node, "LuauDefine_content");
  if (!getDescendent("LuauDefineName", node)) {
    let first = content?.firstChild ?? null;
    while (first && isTrivia(first)) first = first.nextSibling;
    const token =
      first && onHeaderLine(first.from)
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
        `This define has no name: ${WITH_FORM}.`,
        headerLine.from,
        headerLine.to,
      ),
    ];
  }

  const begin = findChildByName(node, "LuauDefine_begin");
  const header = begin
    ? (getDescendent("LuauDefineNameAndInheritance", begin) ?? null)
    : null;
  const headerEnd = header
    ? findChildByName(header, "LuauDefineNameAndInheritance_end")
    : null;
  const reachedWith =
    !!headerEnd && !!getDescendent("LuauWithKeyword", headerEnd);
  const endNode = findChildByName(node, "LuauDefine_end");
  const hasEnd = !!endNode && !!getDescendent("LuauEndKeyword", endNode);
  const diagnostics: InkDiagnostic[] = [];
  const parentNode = header ? getDescendent("LuauDefineParentName", header) : null;
  const parentType = parentNode ? ctx.read(parentNode.from, parentNode.to).trim() : "";
  const nameNode = header ? getDescendent("LuauDefineName", header) : null;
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
    UNREAD_TOKENS.has(rest.name) &&
    (reachedWith || rest.from === header.to)
  ) {
    const readable = lineTextSpan(headerLine.from, header.to, ctx) ?? headerLine;
    return [
      ...diagnostics,
      error(
        reachedWith
          ? `This define cannot be read past \`${readable.text}\`. Its properties go on the lines below the header, and it closes with \`end\`.`
          : `${NAME_RULE} This define header cannot be read past \`${readable.text}\`.`,
        readable.from,
        readable.to,
      ),
    ];
  }

  if (parentNode && STRUCT_KEYWORD_TYPES.has(parentType)) {
    diagnostics.push(
      error(
        `${capitalizedArticle(parentType)} ${parentType} is declared with its own keyword: \`${parentType} NAME { … }\`. \`define\` bodies are Luau and cannot hold style values.`,
        parentNode.from,
        parentNode.to,
      ),
    );
  }
  if (!hasEnd) {
    diagnostics.push(
      error(
        "Define is missing its closing `end` keyword. Without it, every line up to the next `scene`, `branch` or the end of the file is read as part of this define.",
        headerLine.from,
        headerLine.to,
      ),
    );
  }
  if (!content || !header) return diagnostics;

  let child = content.firstChild;
  let comment: SyntaxNode | null = null;
  while (child && isTrivia(child)) {
    if (!TRIVIA.has(child.name)) comment = child;
    child = child.nextSibling;
  }
  if (!child) return diagnostics;
  if (reachedWith) {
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
          `Unexpected \`${afterWith.text}\` after \`with\` in the define header. A define's properties go on the lines below its header: ${WITH_FORM}.`,
          afterWith.from,
          afterWith.to,
        ),
      );
    }
    return diagnostics;
  }
  const unexpected = lineTextSpan(child.from, content.to, ctx);
  if (!unexpected) return diagnostics;
  const isWord = (n: SyntaxNode, word: string) =>
    ctx.read(n.from, n.to) === word;
  let withNode: SyntaxNode | null = null;
  for (
    let sibling: SyntaxNode | null = child;
    sibling && onHeaderLine(sibling.from) && !withNode;
    sibling = sibling.nextSibling
  ) {
    if (isWord(sibling, "with")) withNode = sibling;
    else if (isTrivia(sibling) && !TRIVIA.has(sibling.name)) comment = sibling;
  }
  const commentText =
    withNode && comment && onHeaderLine(comment.from)
      ? lineTextSpan(comment.from, comment.to, ctx)
      : null;
  const asName = withNode ? child.resolveInner(child.from, 1) : null;
  const parent =
    withNode && asName && asName.from === child.from && isWord(asName, "as")
      ? lineTextSpan(asName.to, withNode.from, ctx)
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
    diagnostics.push(
      error(
        `\`${parent.text}\` cannot be an \`as\` parent. ${NAME_RULE}`,
        parent.from,
        parent.to,
      ),
    );
  } else if (onHeaderLine(unexpected.from)) {
    diagnostics.push(
      error(
        `Unexpected \`${unexpected.text}\` in the define header. A header with properties ends in \`with\`: ${WITH_FORM}.`,
        unexpected.from,
        unexpected.to,
      ),
    );
  } else if (hasEnd) {
    diagnostics.push(
      error(
        `This define has a body, so its header line needs \`with\` at the end: ${WITH_FORM}.`,
        unexpected.from,
        unexpected.to,
      ),
    );
  }
  return diagnostics;
}
