import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { AMEND_KEYWORDS } from "../../syntax/amendSyntax";
import { assignmentKeyNode, writtenKeyNode } from "../../syntax/declarations";
import { LIST_ITEM, nestedBlocks, readsLineVarargs } from "../../syntax/defineSyntax";
import { stringLiteralValue } from "../../syntax/literals";
import { isSyntaxTrivia } from "../../syntax/luauTreeHelpers";
import { luauKeyText, nodeNameSet } from "../../syntax/ruleNames";
import type { OpenMarkInTableData } from "../../types/diagnosticTypes";
import type { NodeView, Outcome, ScriptFacts, ScriptRule, ScriptStory } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import diagnostics from "./openMarkInTable.diagnostics.ts";
import varargsDiagnostics from "../../lower/luau/startupVarargs.diagnostics.ts";

const MARK = "...";

const DEFINE_WORD = new RegExp(`\\b(?:${["define", ...AMEND_KEYWORDS].join("|")})\\b`);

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

function marksWithin(node: NodeView, offsets: readonly number[], marks: NodeView[]): void {
  if (node.name === "LuauUnitKeywords") {
    if (node.text() === MARK && node.parent?.name === "LuauTable_content") marks.push(node);
    return;
  }
  let at = 0;
  for (let child = node.firstChild; child && at < offsets.length; child = child.nextSibling) {
    const first = at;
    while (at < offsets.length && offsets[at]! < child.to) at += 1;
    if (at > first) marksWithin(child, offsets.slice(first, at), marks);
  }
}

function marksInTables(statement: NodeView, read: ScriptStory["read"]): NodeView[] {
  const text = read(statement.from, statement.to);
  const offsets: number[] = [];
  if (DEFINE_WORD.test(text)) {
    for (let at = text.indexOf(MARK); at >= 0; at = text.indexOf(MARK, at + 1)) offsets.push(statement.from + at);
  }
  const marks: NodeView[] = [];
  if (offsets.length > 0) marksWithin(statement, offsets, marks);
  return marks;
}

function openMark(node: NodeView, script: ScriptFacts, read: ScriptStory["read"]): Outcome[] {
  const levels = node.parent ? levelsToTable(node.parent) : [];
  const name = levels.findLast((level) => level !== ITEM)?.written;
  if (!name || readsLineVarargs(node, read, script.loweredTypes)) return [];
  const entry = diagnostics[levels.at(-1) === ITEM ? "open-mark-in-table-item" : "open-mark-in-table"];
  const opened = report(entry, { name, block: nestedBlocks(levels.map(({ block }) => block), "…") });
  const data: OpenMarkInTableData = { openMarkInTable: { name }, expect: MARK };
  return [{ ...validationDiagnostic(opened, node.from, node.to), data, supersedes: [varargsDiagnostics["define-varargs"].code, varargsDiagnostics["override-varargs"].code] }];
}

export const OPEN_MARK_IN_TABLE: ScriptRule = {
  name: "openMarkInTable",
  check(statements, script, { read }) {
    return statements
      .flatMap((statement) => marksInTables(statement, read))
      .flatMap((mark) => openMark(mark, script, read));
  },
};
