import type { SyntaxNode } from "@lezer/common";
import { DEFINE_BLOCK_CONTENT, isBlockStatement, isDefineMember, isDefineMemberContent, VALUE_ENDS } from "../../syntax/defineSyntax";
import { isSyntaxTrivia } from "../../syntax/luauTreeHelpers";
import type { FieldText } from "../../syntax/unassignedFields";
import type { UnreadLines } from "../../syntax/unreadLines";
import { unreadLinesOf } from "../lowerers/lowerLuauDefine";
import { defineReadingContext, readConfigDefine } from "./configDefineReading";

const NOTHING_UNREAD: UnreadLines = { keys: [], ignored: [] };

function mayBeUnread(child: SyntaxNode, inBlock: boolean): boolean {
  if (inBlock) return isBlockStatement(child) || child.name === "LuauAssignmentOperation";
  if (isSyntaxTrivia(child) || VALUE_ENDS.has(child.name) || child.name === "LuauDefineBody") return false;
  return !isDefineMember(child) || child.name === "LuauMethodDefinition";
}

function mayHoldUnreadLines(define: SyntaxNode): boolean {
  const cursor = define.cursor();
  do {
    const inBlock = cursor.name === DEFINE_BLOCK_CONTENT;
    if (!inBlock && !isDefineMemberContent(cursor.node)) continue;
    for (let child = cursor.node.firstChild; child; child = child.nextSibling) if (mayBeUnread(child, inBlock)) return true;
  } while (cursor.next() && cursor.from < define.to);
  return false;
}

export function unreadDefineLines(defines: readonly SyntaxNode[], text: FieldText): UnreadLines {
  const readings = defines.map((define) => {
    const config = readConfigDefine(define, text.read);
    if (config) return config.report.unread;
    return mayHoldUnreadLines(define) ? unreadLinesOf(define, defineReadingContext(define, text.read)) : NOTHING_UNREAD;
  });
  return { keys: readings.flatMap(({ keys }) => keys), ignored: readings.flatMap(({ ignored }) => ignored) };
}
