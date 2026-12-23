import { assignmentKeyNode, writtenKeyNode } from "../../syntax/declarations";
import { LIST_ITEM, nestedBlocks } from "../../syntax/defineSyntax";
import { isSyntaxTrivia } from "../../syntax/luauTreeHelpers";
import { nodeNameSet } from "../../syntax/ruleNames";
import { DiagnosticSeverity, OPEN_MARK_IN_TABLE_CODE, type OpenMarkInTableData } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule, NodeView } from "../contracts";

const MARK = "...";

const INSIDE_ASSIGNED_TABLE: ReadonlySet<string> = nodeNameSet([
  "LuauTable",
  "LuauTable_content",
  "LuauAssignmentOperation",
  "LuauAssignmentOperation_content",
  "LuauVariableAssignment",
  "LuauVariableAssignment_content",
  "LuauBracketKeyAssignment",
  "LuauBracketKeyAssignment_content",
  "LuauHyphenatedKeyAssignment",
  "LuauHyphenatedKeyAssignment_content",
  "LuauPropertyDefinition_content",
]);

function tableEntryKey(entry: NodeView): NodeView | null {
  if (entry.name !== "LuauAssignmentOperation") return assignmentKeyNode(entry);
  let key = entry.prevSibling;
  while (key && isSyntaxTrivia(key)) key = key.prevSibling;
  return key;
}

function keysToTable(tableContent: NodeView): string[] {
  const keys: string[] = [];
  let holder: NodeView | null = tableContent;
  for (; holder && INSIDE_ASSIGNED_TABLE.has(holder.name); holder = holder.parent) {
    if (holder.parent?.name !== "LuauTable_content") continue;
    if (holder.name === "LuauTable") keys.unshift(LIST_ITEM);
    const key = tableEntryKey(holder);
    if (key) keys.unshift(key.text().trim());
  }
  if (holder?.name !== "LuauPropertyDefinition") return [];
  const key = writtenKeyNode(holder);
  return key ? [key.text().trim(), ...keys] : [];
}

export const OPEN_MARK_IN_TABLE: LocalSyntaxRule = {
  name: "openMarkInTable",
  nodes: ["LuauUnitKeywords"],
  check(node) {
    if (node.text() !== MARK || node.parent?.name !== "LuauTable_content") return [];
    const keys = keysToTable(node.parent);
    const name = keys.findLast((key) => key !== LIST_ITEM);
    if (!name) return [];
    const level = keys.at(-1) === LIST_ITEM ? `an item of \`${name}\`` : `\`${name}\``;
    const data: OpenMarkInTableData = { openMarkInTable: { name }, expect: MARK };
    return [
      {
        kind: "diagnostic",
        from: node.from,
        to: node.to,
        code: OPEN_MARK_IN_TABLE_CODE,
        severity: DiagnosticSeverity.Warning,
        message: `\`...\` opens a block, not a table. To let any property be added to ${level}, write \`${nestedBlocks(keys, "…")}\` without the \`=\`.`,
        data,
      },
    ];
  },
};
