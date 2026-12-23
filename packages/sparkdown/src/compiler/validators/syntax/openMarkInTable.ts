import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { assignmentKeyNode, writtenKeyNode } from "../../syntax/declarations";
import { LIST_ITEM, nestedBlocks } from "../../syntax/defineSyntax";
import { stringLiteralValue } from "../../syntax/literals";
import { isSyntaxTrivia } from "../../syntax/luauTreeHelpers";
import { luauKeyText, nodeNameSet } from "../../syntax/ruleNames";
import { DEFINE_VARARGS_CODE, DiagnosticSeverity, OPEN_MARK_IN_TABLE_CODE, type OpenMarkInTableData } from "../../types/diagnosticTypes";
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

interface TableLevel {
  written: string;
  block: string;
}

const ITEM: TableLevel = { written: LIST_ITEM, block: LIST_ITEM };

function levelOf(key: NodeView): TableLevel {
  const written = key.text().trim();
  if (key.name === "LuauDefineParenKey") {
    return { written, block: luauKeyText(getDescendent("LuauDefineParenKeyText", key)?.text().trim() ?? "") };
  }
  if (key.name !== "LuauTableIndexDeclaration") return { written, block: luauKeyText(written) };
  const quoted = getDescendent(["LuauDoubleQuotedString", "LuauSingleQuotedString"], key)?.text().trim();
  const isWholeKey = quoted === written.slice(1, -1).trim();
  return { written, block: quoted && isWholeKey ? luauKeyText(stringLiteralValue(quoted, false)) : written };
}

function tableEntryKey(entry: NodeView): NodeView | null {
  if (entry.name !== "LuauAssignmentOperation") return assignmentKeyNode(entry);
  let key = entry.prevSibling;
  while (key && isSyntaxTrivia(key)) key = key.prevSibling;
  return key;
}

function levelsToTable(tableContent: NodeView): TableLevel[] {
  const levels: TableLevel[] = [];
  let holder: NodeView | null = tableContent;
  for (; holder && INSIDE_ASSIGNED_TABLE.has(holder.name); holder = holder.parent) {
    if (holder.parent?.name !== "LuauTable_content") continue;
    if (holder.name === "LuauTable") levels.unshift(ITEM);
    const key = tableEntryKey(holder);
    if (key) levels.unshift(levelOf(key));
  }
  if (holder?.name !== "LuauPropertyDefinition") return [];
  const key = writtenKeyNode(holder);
  return key ? [levelOf(key), ...levels] : [];
}

export const OPEN_MARK_IN_TABLE: LocalSyntaxRule = {
  name: "openMarkInTable",
  nodes: ["LuauUnitKeywords"],
  check(node) {
    if (node.text() !== MARK || node.parent?.name !== "LuauTable_content") return [];
    const levels = levelsToTable(node.parent);
    const name = levels.findLast((level) => level !== ITEM)?.written;
    if (!name) return [];
    const level = levels.at(-1) === ITEM ? `an item of \`${name}\`` : `\`${name}\``;
    const data: OpenMarkInTableData = { openMarkInTable: { name }, expect: MARK };
    return [
      {
        kind: "diagnostic",
        from: node.from,
        to: node.to,
        code: OPEN_MARK_IN_TABLE_CODE,
        severity: DiagnosticSeverity.Warning,
        message: `\`...\` opens a block, not a table. To let any property be added to ${level}, write \`${nestedBlocks(levels.map(({ block }) => block), "…")}\` without the \`=\`.`,
        data,
        supersedes: [DEFINE_VARARGS_CODE],
      },
    ];
  },
};
