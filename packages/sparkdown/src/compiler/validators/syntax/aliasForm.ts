import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import {
  defineHeader,
  defineKindNode,
  defineOfMemberContent,
  defineParentNode,
  isDefineMemberContent,
  propertyKeyNode,
} from "../../utils/defineParts";
import { findChildByName } from "../../utils/findChildByName";
import { processLuauEscapes } from "../../utils/stringLiteralValue";
import { nodeNameSet } from "../../utils/nodeNameSet";
import type { LocalSyntaxRule, NodeView, Outcome } from "../contracts";

export const ALIAS_FORM_CODE = "alias-form";

const STRING_INDEX: ReadonlySet<string> = nodeNameSet(["LuauDoubleQuotedString", "LuauSingleQuotedString"]);

const QUOTED_NAME = 'An alias is a quoted name in a list: `aliases = { "STRANGER" }`';

const isTrivia = (node: NodeView) => node.name.endsWith("Whitespace") || node.name.endsWith("Comment");

const refusal = (from: number, to: number, message: string): Outcome => ({
  kind: "diagnostic",
  from,
  to,
  code: ALIAS_FORM_CODE,
  severity: DiagnosticSeverity.Error,
  message: { kind: "markdown", value: message },
});

function propertyName(property: NodeView): string | undefined {
  const content = findChildByName(property, "LuauPropertyDefinition_content");
  if (content && findChildByName(content, "LuauBracketKeyAssignment")) return undefined;
  const blockKey = propertyKeyNode(property);
  if (blockKey && blockKey.name !== "LuauVariableName") return undefined;
  const ownBegin = findChildByName(property, "LuauPropertyDefinition_begin");
  const keywordKey = ownBegin ? getDescendent("LuauDefineKeywordKey", ownBegin) : undefined;
  const begin =
    keywordKey || blockKey
      ? undefined
      : getDescendent(["LuauVariableAssignment_begin", "LuauSparkdownExplicitVariableAssignment_begin"], property);
  const name = keywordKey ?? blockKey ?? getDescendent("LuauVariableName", begin ?? property);
  return name?.text().trim();
}

function defineTypeOf(content: NodeView): string {
  const define = defineOfMemberContent(content);
  if (!define) return "";
  const parent = defineParentNode(define);
  const type = parent ? parent.text().trim() : (defineKindNode(define)?.text().trim() ?? "");
  if (type) return type;
  const header = defineHeader(define);
  return (header && getDescendent("LuauDefineName", header)?.text().trim()) || "";
}

function assignmentValues(property: NodeView): NodeView[] {
  const operation = getDescendent("LuauAssignmentOperation_content", property);
  return (operation?.children() ?? []).filter((child) => child.name !== "LuauAssignmentOperator" && !isTrivia(child));
}

function aliasEntries(property: NodeView): NodeView[][] | Outcome {
  const own = findChildByName(property, "LuauPropertyDefinition_content");
  const blockAssignment = own ? findChildByName(own, "LuauDefineBlockAssignment") : null;
  const block = blockAssignment ? getDescendent("LuauDefineBlock", blockAssignment) : undefined;
  let container = block ? findChildByName(block, "LuauDefineBlock_content") : null;
  if (!block) {
    const values = assignmentValues(property);
    const table = values.length === 1 && values[0]!.name === "LuauTable" ? values[0]! : null;
    if (!table) return values.length === 0 ? [] : refusal(values[0]!.from, values.at(-1)!.to, QUOTED_NAME);
    container = findChildByName(table, "LuauTable_content");
  }
  const entries: NodeView[][] = [];
  let entry: NodeView[] = [];
  for (let child = container?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name.endsWith("Separator") || (block && child.name === "Newline")) {
      entries.push(entry);
      entry = [];
    } else if (!isTrivia(child) && child.name !== "Newline") {
      entry.push(child);
    }
  }
  entries.push(entry);
  return entries;
}

export const ALIAS_FORM: LocalSyntaxRule = {
  name: "aliasForm",
  nodes: ["LuauPropertyDefinition"],
  check(node) {
    const content = node.parent;
    if (!content || !isDefineMemberContent(content) || propertyName(node) !== "aliases") return [];
    if (defineTypeOf(content) !== "character") return [];
    const entries = aliasEntries(node);
    if (!Array.isArray(entries)) return [entries];
    const outcomes: Outcome[] = [];
    for (const entry of entries) {
      if (entry.length === 0) continue;
      const string = entry.length === 1 && STRING_INDEX.has(entry[0]!.name) ? entry[0]! : null;
      const value = string ? findChildByName(string, `${string.name}_content`) : null;
      const at = value ?? string;
      if (!at) {
        outcomes.push(refusal(entry[0]!.from, entry.at(-1)!.to, QUOTED_NAME));
      } else if (!(value ? processLuauEscapes(value.text()) : "")) {
        outcomes.push(refusal(at.from, at.to, "An alias cannot be empty"));
      }
    }
    return outcomes;
  },
};
