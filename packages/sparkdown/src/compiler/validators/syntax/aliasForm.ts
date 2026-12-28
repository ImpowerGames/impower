import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { listValue, propertyNameNode } from "../../syntax/declarations";
import { defineHeader, defineKindNode, defineOfMemberContent, isDefineMemberContent } from "../../syntax/defineSyntax";
import { findChildByName } from "../../syntax/cstTraversal";
import { processLuauEscapes } from "../../syntax/literals";
import { nodeNameSet } from "../../syntax/ruleNames";
import type { LocalSyntaxRule, NodeView, Outcome } from "../contracts";
import diagnostics from "./aliasForm.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

const STRING_INDEX: ReadonlySet<string> = nodeNameSet(["LuauDoubleQuotedString", "LuauSingleQuotedString"]);

const unquoted = (first: NodeView, last: NodeView): Outcome => validationDiagnostic(report(diagnostics["unquoted-alias"]), first.from, last.to);

function defineTypeOf(content: NodeView): string {
  const define = defineOfMemberContent(content);
  if (!define) return "";
  const kind = defineKindNode(define)?.text().trim() ?? "";
  if (kind) return kind;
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
      return list.loose.length === 0 ? [] : [unquoted(list.loose[0]!, list.loose.at(-1)!)];
    }
    const outcomes: Outcome[] = [];
    for (const entry of list.entries) {
      if (entry.length === 0) continue;
      const string = entry.length === 1 && STRING_INDEX.has(entry[0]!.name) ? entry[0]! : null;
      const value = string ? findChildByName(string, `${string.name}_content`) : null;
      const at = value ?? string;
      if (!at) {
        outcomes.push(unquoted(entry[0]!, entry.at(-1)!));
      } else if (!(value ? processLuauEscapes(value.text()) : "")) {
        outcomes.push(validationDiagnostic(report(diagnostics["empty-alias"]), at.from, at.to));
      }
    }
    return outcomes;
  },
};
