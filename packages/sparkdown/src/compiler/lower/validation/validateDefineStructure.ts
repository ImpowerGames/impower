import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { ErrorType } from "../../types/Error";
import { amendKeywordNode, configKindOf } from "../../syntax/amendSyntax";
import { blockIsClosed } from "../../syntax/braceBlocks";
import { findChildByName, isTopLevelNode } from "../../syntax/cstTraversal";
import { isFunctionBody, nestedDeclarationPosition } from "../../syntax/declarationPlacement";
import {
  OWN_KEYWORD_KINDS,
  configDefineKind,
  defineBody,
  defineHeader,
  defineKindNode,
  defineOfMemberContent,
  firstUnexpectedHeaderToken,
  isOwnKeywordDeclaration,
  ownKeywordNode,
  unreadHeaderToken,
} from "../../syntax/defineSyntax";
import { missingParentValues, parentWordWithoutName } from "../../syntax/parentClause";
import parentDiagnostics from "../../syntax/parentClause.diagnostics.ts";
import { isCommentNode, isSyntaxTrivia as isTrivia, lineTextSpan } from "../../syntax/luauTreeHelpers";
import { BUILTIN_TYPE_NAME_CODE, type InkDiagnostic } from "../../types/diagnosticTypes";
import type { LowerContext } from "../context";
import { makeSource } from "../weave/debugMetadata";
import { amendStructureProblems } from "./validateAmendStructure";

const VOWELS: ReadonlySet<string> = new Set(["a", "e", "i", "o", "u"]);

export function capitalizedArticle(word: string): string {
  return VOWELS.has(word.charAt(0).toLowerCase()) ? "An" : "A";
}

const BRACE_HEADER = "`define KIND.NAME [as PARENT] {`";
const BRACE_FORM = "`define KIND.NAME [as PARENT] { … }`";
const NAME_RULE =
  "Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters (`mia@night`).";

type DefineError = (message: string, from: number, to: number) => InkDiagnostic;

const defineError =
  (ctx: LowerContext): DefineError =>
  (message, from, to) => ({
    message,
    severity: ErrorType.Error,
    source: makeSource(from, to, ctx),
  });

export function validateDefineStructure(
  node: SyntaxNode,
  ctx: LowerContext,
): InkDiagnostic[] {
  const headerLine = lineTextSpan(node.from, node.to, ctx);
  if (!headerLine) return [];
  const amended = amendStructureProblems(node, ctx, headerLine);
  if (amended) return amended;
  const error = defineError(ctx);
  const onHeaderLine = (pos: number) =>
    ctx.lineNumber(pos) === ctx.lineNumber(headerLine.from);

  const content = findChildByName(node, "LuauDefine_content");
  const namedHeader = defineHeader(node);
  const headerName = namedHeader ? getDescendent("LuauDefineName", namedHeader) : null;
  if (!headerName) {
    let first = unreadHeaderToken(node) ?? content?.firstChild ?? null;
    while (first && isTrivia(first)) first = first.nextSibling;
    const token =
      first && first.name !== "LuauDefineBody" && onHeaderLine(first.from)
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
  return validateBraceDefine(node, ctx, headerLine, error, onHeaderLine);
}

function structKeywordKind(
  node: SyntaxNode | null,
  ctx: LowerContext,
  error: DefineError,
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
  return null;
}

export function validateWholeKindDefine(
  define: SyntaxNode,
  nameNode: SyntaxNode,
  members: readonly { name: string }[],
  ctx: LowerContext,
): void {
  if (!defineBody(define) || defineKindNode(define) || amendKeywordNode(define)) return;
  // value-level: the name of a property or method, already read
  if (members.length > 0 && members.every(({ name }) => name.startsWith("$"))) return;
  const kindError = structKeywordKind(nameNode, ctx, defineError(ctx));
  if (kindError) ctx.diagnostics?.push(kindError);
}

function firstCommentFrom(define: SyntaxNode, from: number, to: number): number | null {
  const cursor = define.cursor();
  do {
    if (cursor.from >= to) return null;
    if (cursor.from >= from && isCommentNode(cursor.node)) {
      return cursor.from;
    }
  } while (cursor.next());
  return null;
}

function headerTrailingDiagnostic(
  node: SyntaxNode,
  header: SyntaxNode,
  first: SyntaxNode,
  body: SyntaxNode | null,
  headerLine: { from: number; to: number; text: string },
  ctx: LowerContext,
  error: DefineError,
): InkDiagnostic {
  const onHeaderLine = (pos: number) =>
    ctx.lineNumber(pos) === ctx.lineNumber(headerLine.from);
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
    if (isCommentNode(next)) commented = true;
  }
  if (parent && !commented) {
    return error(
      `\`${parent.text}\` cannot be an \`as\` parent. ${NAME_RULE}`,
      parent.from,
      parent.to,
    );
  }
  const readable = lineTextSpan(headerLine.from, first.from, ctx) ?? headerLine;
  return error(
    `This define header cannot be read past \`${readable.text}\`. A define header is ${BRACE_HEADER} or \`define NAME {\`, and its body goes inside the braces. ${NAME_RULE}`,
    readable.from,
    readable.to,
  );
}

function validateBraceDefine(
  node: SyntaxNode,
  ctx: LowerContext,
  headerLine: { from: number; to: number; text: string },
  error: DefineError,
  onHeaderLine: (pos: number) => boolean,
): InkDiagnostic[] {
  const unnamedParent = parentWordWithoutName(node, headerLine.to, (from, to) => ctx.read(from, to));
  if (unnamedParent) {
    return [
      {
        report: report(parentDiagnostics["missing-parent-name"], missingParentValues(node, "define")),
        source: makeSource(unnamedParent.from, unnamedParent.to, ctx),
      },
    ];
  }
  const header = defineHeader(node);
  const body = defineBody(node);
  const first = firstUnexpectedHeaderToken(node);
  if (header && first && first.name !== "LuauDefineBody" && onHeaderLine(first.from)) {
    return [headerTrailingDiagnostic(node, header, first, body, headerLine, ctx, error)];
  }
  if (!body) {
    if (first?.name === "LuauTable") {
      return [
        error(
          `A define's \`{\` goes at the end of its header line: ${BRACE_HEADER}.`,
          first.from,
          first.from + 1,
        ),
      ];
    }
    return [error(`A define's body goes in braces: ${BRACE_FORM}.`, headerLine.from, headerLine.to)];
  }
  const diagnostics: InkDiagnostic[] = [];
  const kindNode = header ? (getDescendent("LuauDefineKindName", header) ?? null) : null;
  const parentNode = header ? (getDescendent("LuauDefineParentName", header) ?? null) : null;
  const nameNode = header ? (getDescendent("LuauDefineName", header) ?? null) : null;
  const kindError =
    structKeywordKind(kindNode, ctx, error) ?? structKeywordKind(parentNode, ctx, error);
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

export function validateDefineTypeShadow(
  name: string,
  range: { from: number; to: number },
  ctx: LowerContext,
): void {
  if (!ctx.diagnostics) return;
  const trimmed = name.trim();
  const isInDocumentType = ctx.defineTypeNames?.has(trimmed) ?? false;
  const isBuiltinType = ctx.builtinTypeNames?.has(trimmed) ?? false;
  if (!isInDocumentType && !isBuiltinType) return;
  const message = !isInDocumentType
    ? `'${trimmed}' is a reserved builtin type/namespace. The bare name now ` +
      `refers to this variable, which will break '${trimmed}.<member>' access — ` +
      `rename this variable.`
    : `'${trimmed}' shadows the define type of the same name. The bare name ` +
      `now refers to this variable — reference the define as '${trimmed}.<member>' ` +
      `or rename this variable.`;
  ctx.diagnostics.push({
    message,
    ...(isBuiltinType ? { code: BUILTIN_TYPE_NAME_CODE } : {}),
    severity: ErrorType.Warning,
    source: makeSource(range.from, range.to, ctx),
  });
}

function misplacedDeclaration(
  node: SyntaxNode,
  ctx: LowerContext,
): { keyword: string; at: { from: number; to: number } } | undefined {
  const amend = amendKeywordNode(node);
  if (amend) return { keyword: ctx.read(amend.from, amend.to), at: amend };
  if (node.name === "LuauDefine") {
    const kind = configDefineKind(node, (from, to) => ctx.read(from, to));
    return kind ? { keyword: kind, at: defineKindNode(node) ?? node } : undefined;
  }
  const keyword = ownKeywordNode(node);
  return keyword && { keyword: ctx.read(keyword.from, keyword.to), at: keyword };
}

export function validateTopLevelDeclaration(
  node: SyntaxNode,
  ctx: LowerContext,
): InkDiagnostic | undefined {
  if (node.name !== "LuauDefine" && !isOwnKeywordDeclaration(node.name)) {
    return undefined;
  }
  const declaration = misplacedDeclaration(node, ctx);
  if (!declaration || isTopLevelNode(node)) return undefined;
  const position = nestedDeclarationPosition(node, (from, to) => ctx.read(from, to));
  ctx.recordRead?.({
    kind: "declarationPosition",
    value: position ?? "",
    node: node.name,
    from: node.from,
  });
  if (!position) return undefined;
  const article = capitalizedArticle(position).toLowerCase();
  return {
    message: `'${declaration.keyword}' is a top-level declaration and cannot be written inside ${article} ${position}`,
    severity: ErrorType.Error,
    source: makeSource(declaration.at.from, declaration.at.to, ctx),
  };
}

export function validateDefineBodyDeclarations(
  define: SyntaxNode,
  ctx: LowerContext,
): InkDiagnostic[] {
  const found: InkDiagnostic[] = [];
  const reportsMembers = configKindOf(define, (from, to) => ctx.read(from, to)) !== null;
  const visit = (parent: SyntaxNode) => {
    const reported = reportsMembers
      && (parent.name === "LuauDefineBlock_content" || defineOfMemberContent(parent)?.from === define.from);
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (isFunctionBody(child.name)) continue;
      const misplaced = validateTopLevelDeclaration(child, ctx);
      if (!misplaced) visit(child);
      else if (!reported) found.push(misplaced);
    }
  };
  visit(define);
  return found;
}
