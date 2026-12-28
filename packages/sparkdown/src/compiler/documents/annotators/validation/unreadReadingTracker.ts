import type { SyntaxNode, Tree } from "@lezer/common";
import { eachNodeTouching, parentInStatement } from "../../../syntax/cstTraversal";
import { isDefineMemberContent } from "../../../syntax/defineSyntax";
import { containsUnreadToken, nodeNameSet, UNREAD_TOKENS } from "../../../syntax/ruleNames";
import { closureReadingErrors } from "../../../typecheck/bridge/closureReading";
import type { LuauDocumentCache } from "../../../typecheck/bridge/luauDocumentCache";
import { loweredLuauBodyOf, SPARKDOWN_ONLY } from "../../../typecheck/bridge/LuauUnitNodes";
import {
  luauPositionOffset,
  readLuauBlock,
  readLuauMethod,
  readLuauStatements,
} from "../../../typecheck/bridge/readLuauAst";
import type { LoweredReading } from "./ReadingConsultations";
import { type HeldSpan, type Span, spanKey } from "./SpansAcrossEdits";

const PURE_LUAU_BODY_CONTENT = nodeNameSet([
  "LuauDefine_content",
  "LuauDefineBody_content",
  "LuauMethodDefinition_content",
  "LuauSparkleHandlerClosure_content",
  "LuauFunctionDefinition_content",
  "LuauFunctionBody_content",
  "LuauForLoop_content",
  "LuauWhileLoop_content",
  "LuauLoopBodyWithoutDo_content",
  "LuauRepeatLoop_content",
  "LuauDoBlock_content",
  "LuauIfBlock_content",
  "LuauElseifBlock_content",
  "LuauElseBlock_content",
  "LuauAlternatorArms_content",
  "LuauFunctionTypeDeclaration_content",
]);

const ALTERNATOR_CONTENT = nodeNameSet(["LuauAlternatorArms_content"]);
const MEMBER_FUNCTIONS = nodeNameSet(["LuauMethodDefinition", "LuauFunctionDefinition"]);
const MEMBER_CONTENT = nodeNameSet(["LuauDefine_content", "LuauDefineBody_content", "LuauSparkleHandlerClosure_content"]);

function armNodeOf(node: SyntaxNode | null): SyntaxNode | null {
  while (node && !ALTERNATOR_CONTENT.has(node.parent?.name ?? "")) node = node.parent;
  return node;
}

function unreadArmAround(armNode: SyntaxNode): Span | null {
  let first = armNode;
  while (first.prevSibling && first.prevSibling.name !== "LuauAlternatorSeparator") first = first.prevSibling;
  let to = first.to;
  let unread = false;
  for (let node: SyntaxNode | null = first; node && node.name !== "LuauAlternatorSeparator"; node = node.nextSibling) {
    unread ||= containsUnreadToken(node);
    to = node.to;
  }
  return unread ? { from: first.from, to } : null;
}

function bodyStatementOf(node: SyntaxNode | null): SyntaxNode | null {
  while (node && !PURE_LUAU_BODY_CONTENT.has(node.parent?.name ?? "")) node = node.parent;
  return node;
}

function outermostStatementOf(statement: SyntaxNode): SyntaxNode {
  let top = statement;
  for (let parent = parentInStatement(statement); parent; parent = parentInStatement(parent)) {
    if (MEMBER_CONTENT.has(parent.name)) break;
    if (!parent.name.startsWith("Luau") || parent.name.startsWith("LuauSparkdown") || SPARKDOWN_ONLY.has(parent.name)) break;
    top = parent;
  }
  return top;
}

function readingRootedAt(node: SyntaxNode): SyntaxNode | null {
  if (!node.name.startsWith("Luau") || node.name.startsWith("LuauSparkdown")) return null;
  if (SPARKDOWN_ONLY.has(node.name.replace(/_content$/, "")) || MEMBER_CONTENT.has(node.name)) return null;
  return outermostStatementOf(node) === node ? readingAround(node) : null;
}

export function bodiesWalkedHoldUnreadToken(tree: Tree | undefined, from: number, to: number): boolean {
  if (!tree) return false;
  let found = false;
  eachNodeTouching(tree, from, to, (nodeRef) => {
    found ||= UNREAD_TOKENS.has(nodeRef.name);
    if (found) return false;
    const handler = nodeRef.name === "LuauSparkleHandlerClosure_content";
    if (!handler && MEMBER_CONTENT.has(nodeRef.name)) return true;
    if (!handler && !PURE_LUAU_BODY_CONTENT.has(nodeRef.name) && !MEMBER_FUNCTIONS.has(nodeRef.name)) {
      found = readingRootedAt(nodeRef.node) !== null && containsUnreadToken(nodeRef.node);
      return !found;
    }
    found = containsUnreadToken(handler ? nodeRef.node : outermostStatementOf(nodeRef.node));
    return false;
  });
  return found;
}

export function loweredReadingFor(
  node: SyntaxNode | null,
  documentText: () => string,
  cache: Map<string, LoweredReading>,
  luauCache?: LuauDocumentCache,
): LoweredReading | undefined {
  const body = loweredLuauBodyOf(node);
  if (!body) return undefined;
  const key = `${body.from}:${body.to}`;
  let lowered = cache.get(key);
  if (!lowered) {
    const text = documentText();
    const content = body.getChild("LuauSparkleHandlerClosure_content");
    const reading =
      body.name === "LuauMethodDefinition"
        ? readLuauMethod(body, text, luauCache)
        : content
          ? readLuauStatements([content], text, luauCache)
          : readLuauBlock([body], text, false, {}, luauCache);
    const errors = closureReadingErrors(reading.errors, body, text, luauCache)
      .filter((error) => !error.sparkdown && !error.pastChunkEnd)
      .map((error) => ({
        message: error.message,
        from: luauPositionOffset(error.location.begin, text, luauCache),
        to: luauPositionOffset(error.location.end, text, luauCache),
      }));
    lowered = { body: { from: body.from, to: body.to }, errors };
    cache.set(key, lowered);
  }
  return lowered;
}

export function loweredReadingReportsFor(
  errors: LoweredReading["errors"] | undefined,
  read: (from: number, to: number) => string,
  luauText: string,
  from: number,
  to: number,
): boolean {
  return !!errors?.some(
    (error) =>
      error.message === luauText &&
      ((error.from <= to && from <= error.to) || (to <= error.from && read(to, error.from).trim() === "")),
  );
}

export type UnreadReadings = Map<string, ReadonlyMap<string, Span>>;

function readingAround(statement: SyntaxNode): SyntaxNode | null {
  const top = outermostStatementOf(statement);
  if (isDefineMemberContent(top.parent) && !MEMBER_FUNCTIONS.has(top.name)) return null;
  return top.parent?.name === "LuauSparkleHandlerClosure_content" ? top.parent : top;
}

function unreadStatementsIn(
  reading: SyntaxNode,
  documentText: () => string,
  cache: UnreadReadings,
  luauCache?: LuauDocumentCache,
): ReadonlyMap<string, Span> {
  const key = `${reading.name}:${reading.from}:${reading.to}`;
  const owned = cache.get(key);
  if (owned) return owned;
  const found = new Map<string, Span>();
  if (containsUnreadToken(reading)) {
    const text = documentText();
    const ranges =
      reading.name === "LuauMethodDefinition"
        ? readLuauMethod(reading, text, luauCache).unreadStatements
        : reading.name === "LuauSparkleHandlerClosure_content"
          ? readLuauStatements([reading], text, luauCache).unreadStatements
          : readLuauBlock([reading], text, false, {}, luauCache).unreadStatements ?? [];
    for (const range of ranges) {
      const statement = bodyStatementOf(reading.resolveInner(range.from, 1));
      if (statement) found.set(spanKey(statement), { from: statement.from, to: statement.to });
    }
  }
  cache.set(key, found);
  return found;
}

export function ownedByUnreadReadingIn(
  node: SyntaxNode,
  documentText: () => string,
  cache: UnreadReadings,
  luauCache?: LuauDocumentCache,
): boolean {
  const arm = armNodeOf(node);
  if (arm) return unreadArmAround(arm) !== null;
  const statement = bodyStatementOf(node);
  if (!statement) return false;
  const reading = readingAround(statement);
  if (!reading) return UNREAD_TOKENS.has(statement.name);
  return unreadStatementsIn(reading, documentText, cache, luauCache).has(spanKey(statement));
}

export function unreadStatementsTouching(
  tree: Tree,
  from: number,
  to: number,
  documentText: () => string,
  cache: UnreadReadings,
  luauCache?: LuauDocumentCache,
): HeldSpan[] {
  const found = new Map<string, HeldSpan>();
  const add = (span: Span, holder: Span) => found.set(spanKey(span), { ...span, holder: { from: holder.from, to: holder.to } });
  eachNodeTouching(tree, from, to, ({ node }) => {
    const parent = node.parent?.name ?? "";
    if (ALTERNATOR_CONTENT.has(parent)) {
      const arm = unreadArmAround(node);
      if (arm) add(arm, arm);
      return false;
    }
    const reading = PURE_LUAU_BODY_CONTENT.has(parent) ? readingAround(node) : readingRootedAt(node);
    if (!reading) return true;
    for (const statement of unreadStatementsIn(reading, documentText, cache, luauCache).values()) add(statement, reading);
    return true;
  });
  return [...found.values()];
}
