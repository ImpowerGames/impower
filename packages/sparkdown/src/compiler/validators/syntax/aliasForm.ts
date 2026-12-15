import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { listValue, propertyNameNode } from "../../utils/declarationParts";
import { defineHeader, defineKindNode, defineOfMemberContent, defineParentNode, isConfigDefineKind, isDefineMemberContent } from "../../utils/defineParts";
import { findChildByName } from "../../utils/findChildByName";
import { processLuauEscapes } from "../../utils/stringLiteralValue";
import { nodeNameSet } from "../../utils/nodeNameSet";
import type { LocalSyntaxRule, NodeView, Outcome } from "../contracts";

export const ALIAS_FORM_CODE = "alias-form";

const STRING_INDEX: ReadonlySet<string> = nodeNameSet(["LuauDoubleQuotedString", "LuauSingleQuotedString"]);

const QUOTED_NAME = 'An alias is a quoted name in a list: `aliases = { "STRANGER" }`';

const refusal = (from: number, to: number, message: string): Outcome => ({
  kind: "diagnostic",
  from,
  to,
  code: ALIAS_FORM_CODE,
  severity: DiagnosticSeverity.Error,
  message: { kind: "markdown", value: message },
});

function defineTypeOf(content: NodeView): string {
  const define = defineOfMemberContent(content);
  if (!define) return "";
  const kind = defineKindNode(define)?.text().trim() ?? "";
  if (isConfigDefineKind(kind)) return kind;
  const type = defineParentNode(define)?.text().trim() ?? kind;
  if (type) return type;
  const header = defineHeader(define);
  return (header && getDescendent("LuauDefineName", header)?.text().trim()) || "";
}

export const ALIAS_FORM: LocalSyntaxRule = {
  name: "aliasForm",
  nodes: ["LuauPropertyDefinition"],
  check(node) {
    const content = node.parent;
    if (!content || !isDefineMemberContent(content) || propertyNameNode(node)?.text().trim() !== "aliases") return [];
    if (defineTypeOf(content) !== "character") return [];
    const list = listValue(node);
    if ("loose" in list) {
      return list.loose.length === 0 ? [] : [refusal(list.loose[0]!.from, list.loose.at(-1)!.to, QUOTED_NAME)];
    }
    const outcomes: Outcome[] = [];
    for (const entry of list.entries) {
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
