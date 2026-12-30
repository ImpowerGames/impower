import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { amendKeywordNode, configKindOf } from "../../syntax/amendSyntax";
import { blockIsClosed } from "../../syntax/braceBlocks";
import { findChildByName, isTopLevelNode } from "../../syntax/cstTraversal";
import { isFunctionBody, nestedDeclarationPlace, positionOf, type DeclarationPlace } from "../../syntax/declarationPlacement";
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
import type { InkDiagnostic, ShadowedTypeData } from "../../types/diagnosticTypes";
import type { LowerContext } from "../context";
import { makeSource } from "../weave/debugMetadata";
import { amendStructureProblems } from "./validateAmendStructure";
import diagnostics from "./validateDefineStructure.diagnostics.ts";

type PlaceReport = (report: Reported, from: number, to: number) => InkDiagnostic;

const placedIn =
  (ctx: LowerContext): PlaceReport =>
  (reported, from, to) => ({ report: reported, source: makeSource(from, to, ctx) });

export function validateDefineStructure(
  node: SyntaxNode,
  ctx: LowerContext,
): InkDiagnostic[] {
  const headerLine = lineTextSpan(node.from, node.to, ctx);
  if (!headerLine) return [];
  const amended = amendStructureProblems(node, ctx, headerLine);
  if (amended) return amended;
  const placed = placedIn(ctx);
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
      return [placed(report(diagnostics["invalid-define-name"], { name: token.text }), token.from, token.to)];
    }
    return [placed(report(diagnostics["unnamed-define"]), headerLine.from, headerLine.to)];
  }
  return validateBraceDefine(node, ctx, headerLine, placed, onHeaderLine);
}

function structKeywordKind(
  node: SyntaxNode | null,
  ctx: LowerContext,
  placed: PlaceReport,
): InkDiagnostic | null {
  if (!node) return null;
  const element = ctx.read(node.from, node.to).trim();
  return OWN_KEYWORD_KINDS.has(element) ? placed(report(diagnostics["element-in-define"], { element }), node.from, node.to) : null;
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
  const kindError = structKeywordKind(nameNode, ctx, placedIn(ctx));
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
  placed: PlaceReport,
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
    return placed(report(diagnostics["invalid-define-parent"], { parent: parent.text }), parent.from, parent.to);
  }
  const readable = lineTextSpan(headerLine.from, first.from, ctx) ?? headerLine;
  return placed(report(diagnostics["unread-define-header"], { header: readable.text }), readable.from, readable.to);
}

function validateBraceDefine(
  node: SyntaxNode,
  ctx: LowerContext,
  headerLine: { from: number; to: number; text: string },
  placed: PlaceReport,
  onHeaderLine: (pos: number) => boolean,
): InkDiagnostic[] {
  const unnamedParent = parentWordWithoutName(node, headerLine.to, (from, to) => ctx.read(from, to));
  if (unnamedParent) {
    return [placed(report(parentDiagnostics["missing-parent-name"], missingParentValues(node, "define")), unnamedParent.from, unnamedParent.to)];
  }
  const header = defineHeader(node);
  const body = defineBody(node);
  const first = firstUnexpectedHeaderToken(node);
  if (header && first && first.name !== "LuauDefineBody" && onHeaderLine(first.from)) {
    return [headerTrailingDiagnostic(node, header, first, body, headerLine, ctx, placed)];
  }
  if (!body) {
    if (first?.name === "LuauTable") {
      return [placed(report(diagnostics["define-brace-on-later-line"]), first.from, first.from + 1)];
    }
    return [placed(report(diagnostics["unbraced-define-body"]), headerLine.from, headerLine.to)];
  }
  const found: InkDiagnostic[] = [];
  const kindNode = header ? (getDescendent("LuauDefineKindName", header) ?? null) : null;
  const parentNode = header ? (getDescendent("LuauDefineParentName", header) ?? null) : null;
  const nameNode = header ? (getDescendent("LuauDefineName", header) ?? null) : null;
  const kindError =
    structKeywordKind(kindNode, ctx, placed) ?? structKeywordKind(parentNode, ctx, placed);
  if (kindError) found.push(kindError);
  if (parentNode && !kindNode && nameNode) {
    found.push(placed(report(diagnostics["missing-kind-before-parent"]), nameNode.from, parentNode.to));
  }
  if (!blockIsClosed(body)) found.push(placed(report(diagnostics["unclosed-define"]), headerLine.from, headerLine.to));
  return found;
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
  ctx.diagnostics.push({
    report: report(diagnostics[isInDocumentType ? "shadowed-define-type" : "builtin-type-name"], { name: trimmed }),
    ...(isBuiltinType ? { data: { shadowsBuiltinType: true } satisfies ShadowedTypeData } : {}),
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

function misplacedReport(declaration: string, { form, keyword }: DeclarationPlace): Reported {
  if (form === "loop") return report(diagnostics["declaration-inside-loop"], { declaration, loop: keyword });
  if (form !== "block") return report(diagnostics["declaration-inside-body"], { declaration, body: keyword });
  if (keyword === "if") return report(diagnostics["declaration-inside-if-block"], { declaration });
  return report(diagnostics["declaration-inside-block"], { declaration, block: keyword });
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
  const place = nestedDeclarationPlace(node, (from, to) => ctx.read(from, to));
  ctx.recordRead?.({
    kind: "declarationPosition",
    value: place ? positionOf(place) : "",
    node: node.name,
    from: node.from,
  });
  if (!place) return undefined;
  return {
    report: misplacedReport(declaration.keyword, place),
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
