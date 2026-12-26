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
import type { LoweredReadingError } from "./luauScanContext";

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

function armHoldsUnreadToken(armNode: SyntaxNode): boolean {
  let first = armNode;
  while (first.prevSibling && first.prevSibling.name !== "LuauAlternatorSeparator") first = first.prevSibling;
  for (let node: SyntaxNode | null = first; node && node.name !== "LuauAlternatorSeparator"; node = node.nextSibling) {
    if (containsUnreadToken(node)) return true;
  }
  return false;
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

export function bodiesWalkedHoldUnreadToken(tree: Tree | undefined, from: number, to: number): boolean {
  if (!tree) return false;
  let found = false;
  eachNodeTouching(tree, from, to, (nodeRef) => {
    found ||= UNREAD_TOKENS.has(nodeRef.name);
    if (found) return false;
    const handler = nodeRef.name === "LuauSparkleHandlerClosure_content";
    if (!handler && MEMBER_CONTENT.has(nodeRef.name)) return true;
    if (!handler && !PURE_LUAU_BODY_CONTENT.has(nodeRef.name) && !MEMBER_FUNCTIONS.has(nodeRef.name)) return true;
    found = containsUnreadToken(handler ? nodeRef.node : outermostStatementOf(nodeRef.node));
    return false;
  });
  return found;
}

export function loweredReadingErrorsFor(
  node: SyntaxNode | null,
  documentText: () => string,
  cache: Map<string, readonly LoweredReadingError[]>,
  luauCache?: LuauDocumentCache,
): readonly LoweredReadingError[] | undefined {
  const body = loweredLuauBodyOf(node);
  if (!body) return undefined;
  const key = `${body.from}:${body.to}`;
  let errors = cache.get(key);
  if (!errors) {
    const text = documentText();
    const content = body.getChild("LuauSparkleHandlerClosure_content");
    const reading =
      body.name === "LuauMethodDefinition"
        ? readLuauMethod(body, text, luauCache)
        : content
          ? readLuauStatements([content], text, luauCache)
          : readLuauBlock([body], text, false, {}, luauCache);
    errors = closureReadingErrors(reading.errors, body, text, luauCache)
      .filter((error) => !error.sparkdown && !error.pastChunkEnd)
      .map((error) => ({
        message: error.message,
        from: luauPositionOffset(error.location.begin, text, luauCache),
        to: luauPositionOffset(error.location.end, text, luauCache),
      }));
    cache.set(key, errors);
  }
  return errors;
}

export function loweredReadingReportsFor(
  errors: readonly LoweredReadingError[] | undefined,
  read: (from: number, to: number) => string,
  message: string,
  from: number,
  to: number,
): boolean {
  return !!errors?.some(
    (error) =>
      error.message === message &&
      ((error.from <= to && from <= error.to) || (to <= error.from && read(to, error.from).trim() === "")),
  );
}

function unreadStatementsIn(
  reading: SyntaxNode,
  documentText: () => string,
  cache: Map<string, ReadonlySet<string>>,
  luauCache?: LuauDocumentCache,
): ReadonlySet<string> {
  const key = `${reading.name}:${reading.from}:${reading.to}`;
  const owned = cache.get(key);
  if (owned) return owned;
  const found = new Set<string>();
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
      if (statement) found.add(`${statement.from}:${statement.to}`);
    }
  }
  cache.set(key, found);
  return found;
}

export function ownedByUnreadReadingIn(
  node: SyntaxNode,
  documentText: () => string,
  cache: Map<string, ReadonlySet<string>>,
  luauCache?: LuauDocumentCache,
): boolean {
  const arm = armNodeOf(node);
  if (arm) return armHoldsUnreadToken(arm);
  const statement = bodyStatementOf(node);
  if (!statement) return false;
  const top = outermostStatementOf(statement);
  if (isDefineMemberContent(top.parent) && !MEMBER_FUNCTIONS.has(top.name)) {
    return UNREAD_TOKENS.has(statement.name);
  }
  const reading = top.parent?.name === "LuauSparkleHandlerClosure_content" ? top.parent : top;
  return unreadStatementsIn(reading, documentText, cache, luauCache).has(`${statement.from}:${statement.to}`);
}
