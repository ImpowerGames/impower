import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { propertyNameNode } from "../../syntax/declarations";
import { nestedBlocks } from "../../syntax/defineSyntax";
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
  "LuauPropertyDefinition_content",
]);

function tableEntryKey(operation: NodeView): NodeView | null {
  let key = operation.prevSibling;
  while (key && isSyntaxTrivia(key)) key = key.prevSibling;
  return key;
}

function keysToTable(tableContent: NodeView): string[] {
  const keys: string[] = [];
  let holder: NodeView | null = tableContent;
  for (; holder && INSIDE_ASSIGNED_TABLE.has(holder.name); holder = holder.parent) {
    const inTable = holder.name === "LuauAssignmentOperation" && holder.parent?.name === "LuauTable_content";
    const key = inTable ? tableEntryKey(holder) : null;
    if (key) keys.unshift(key.text().trim());
  }
  if (holder?.name !== "LuauPropertyDefinition") return [];
  const key = propertyNameNode(holder) ?? getDescendent("LuauTableIndexDeclaration", holder);
  return key ? [key.text().trim(), ...keys] : [];
}

export const OPEN_MARK_IN_TABLE: LocalSyntaxRule = {
  name: "openMarkInTable",
  nodes: ["LuauUnitKeywords"],
  check(node) {
    if (node.text() !== MARK || node.parent?.name !== "LuauTable_content") return [];
    const keys = keysToTable(node.parent);
    const name = keys.at(-1);
    if (!name) return [];
    const data: OpenMarkInTableData = { openMarkInTable: { name }, expect: MARK };
    return [
      {
        kind: "diagnostic",
        from: node.from,
        to: node.to,
        code: OPEN_MARK_IN_TABLE_CODE,
        severity: DiagnosticSeverity.Warning,
        message: `\`...\` opens a block, not a table. To let any property be added to \`${name}\`, write \`${nestedBlocks(keys, "…")}\` without the \`=\`.`,
        data,
      },
    ];
  },
};
