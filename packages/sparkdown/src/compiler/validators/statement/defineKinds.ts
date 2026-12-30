import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import GRAMMAR from "../../../../language/sparkdown.language-grammar.json";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { amendKeywordNode } from "../../syntax/amendSyntax";
import { skippedHeaderToken } from "../../syntax/braceBlocks";
import { findChildByName } from "../../syntax/cstTraversal";
import { defineHeader, defineParentNode, defineWrittenKindNode, isConfigDefineKind, OWN_KEYWORD_KINDS, ownKeywordNode } from "../../syntax/defineSyntax";
import { DECLARATION_PLACEMENT_CODES } from "../../syntax/declarationPlacement";
import { headerParentNode } from "../../syntax/parentClause";
import type { NodeView, Outcome, ProjectReadView, StatementValidator } from "../contracts";
import { BUILTIN_ENTRY } from "../inputTables";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { KIND_REACHED, TYPES_OF_NAME } from "../tables/defineKinds";
import diagnostics from "./defineKinds.diagnostics.ts";

const hasParentOfKind = (read: ProjectReadView, kind: string, parent: string, own: boolean): boolean =>
  (own && read.has(kind, parent)) ||
  read
    .get(TYPES_OF_NAME, parent)
    .some((type) => (type === kind ? own : read.get(KIND_REACHED, [type, kind]) === true));

const BUILTIN_ELEMENT = new RegExp(`^(?:${GRAMMAR.repository.BuiltinComponentName.match})$`, "u");

const isBuiltinParent = (read: ProjectReadView, keyword: string, parent: string): boolean =>
  parent === keyword ||
  (keyword === "component" && BUILTIN_ELEMENT.test(parent)) ||
  read.get(BUILTIN_ENTRY, [keyword, parent]);

function keywordParentProblems(node: NodeView, keyword: string, read: ProjectReadView): Outcome[] {
  const parentNode = headerParentNode(node);
  const parent = parentNode?.text().trim();
  if (!parentNode || !parent || skippedHeaderToken(node) || isBuiltinParent(read, keyword, parent)) return [];
  const self = parent === getDescendent("LuauDefineName", node)?.text().trim();
  if (!self && read.has(keyword, parent)) return [];
  return [
    {
      ...validationDiagnostic(report(diagnostics[self ? "self-parented-element" : "unknown-element-parent"], { keyword, parent }), parentNode.from, parentNode.to),
      suppressedBy: DECLARATION_PLACEMENT_CODES,
    },
  ];
}

export const DEFINE_KINDS: StatementValidator<NodeView> = {
  name: "define-kinds",
  items: { nodes: ["LuauDefine", "LuauComponent"] },
  check(node, read) {
    const keyword = ownKeywordNode(node) as NodeView | undefined;
    if (keyword) return keywordParentProblems(node, keyword.text().trim(), read);
    const kindNode = defineWrittenKindNode(node);
    const kind = kindNode?.text().trim();
    if (!kindNode || !kind || OWN_KEYWORD_KINDS.has(kind) || amendKeywordNode(node)) return [];
    const config = isConfigDefineKind(kind);
    if (!config && !read.has(kind, "$default")) {
      return [validationDiagnostic(report(diagnostics["define-kind"], { kind }), kindNode.from, kindNode.to)];
    }
    const parentNode = defineParentNode(node);
    const parent = parentNode?.text().trim();
    if (!parentNode || !parent || OWN_KEYWORD_KINDS.has(parent)) return [];
    const begin = findChildByName(node, "LuauDefine_begin");
    if (begin && getDescendent("LuauDefineUnreadHeader", begin)) return [];
    const self = parent === getDescendent("LuauDefineName", defineHeader(node) ?? node)?.text().trim();
    if (config ? hasParentOfKind(read, kind, parent, !self) : !self && read.has(kind, parent)) return [];
    const isUnknown = config || parent === kind || !(read.has(parent, "$default") || read.get(TYPES_OF_NAME, parent).length > 0);
    const entry = diagnostics[self ? "self-parented-define" : isUnknown ? "unknown-define-parent" : "define-parent-of-other-kind"];
    return [validationDiagnostic(report(entry, { kind, parent }), parentNode.from, parentNode.to)];
  },
};
