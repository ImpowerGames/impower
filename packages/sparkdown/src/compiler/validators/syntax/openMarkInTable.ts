import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { propertyNameNode } from "../../syntax/declarations";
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
  "LuauPropertyDefinition_content",
]);

function propertyOfTable(tableContent: NodeView): NodeView | null {
  let holder: NodeView | null = tableContent;
  while (holder && INSIDE_ASSIGNED_TABLE.has(holder.name)) holder = holder.parent;
  return holder?.name === "LuauPropertyDefinition" ? holder : null;
}

export const OPEN_MARK_IN_TABLE: LocalSyntaxRule = {
  name: "openMarkInTable",
  nodes: ["LuauUnitKeywords"],
  check(node) {
    if (node.text() !== MARK || node.parent?.name !== "LuauTable_content") return [];
    const property = propertyOfTable(node.parent);
    const key = property && (propertyNameNode(property) ?? getDescendent("LuauTableIndexDeclaration", property));
    if (!key) return [];
    const name = key.text().trim();
    const data: OpenMarkInTableData = { openMarkInTable: { name }, expect: MARK };
    return [
      {
        kind: "diagnostic",
        from: node.from,
        to: node.to,
        code: OPEN_MARK_IN_TABLE_CODE,
        severity: DiagnosticSeverity.Warning,
        message: `\`...\` opens a block, not a table. To let any property be added to \`${name}\`, write \`${name} { … }\` without the \`=\`.`,
        data,
      },
    ];
  },
};
