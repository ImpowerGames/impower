import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { amendKeywordNode } from "../../syntax/amendSyntax";
import { findChildByName } from "../../syntax/cstTraversal";
import { defineHeader, defineParentNode, defineWrittenKindNode, isConfigDefineKind, OWN_KEYWORD_KINDS } from "../../syntax/defineSyntax";
import type { NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { KIND_REACHED, TYPES_OF_NAME } from "../tables/defineKinds";

export const DEFINE_KIND_CODE = "define-kind";

export const DEFINE_PARENT_CODE = "define-parent";

const hasParentOfKind = (read: ProjectReadView, kind: string, parent: string, own: boolean): boolean =>
  (own && read.has(kind, parent)) ||
  read
    .get(TYPES_OF_NAME, parent)
    .some((type) => (type === kind ? own : read.get(KIND_REACHED, [type, kind]) === true));

export const DEFINE_KINDS: StatementValidator<NodeView> = {
  name: "define-kinds",
  items: { nodes: ["LuauDefine"] },
  check(node, read) {
    const kindNode = defineWrittenKindNode(node);
    const kind = kindNode?.text().trim();
    if (!kindNode || !kind || OWN_KEYWORD_KINDS.has(kind) || amendKeywordNode(node)) return [];
    const config = isConfigDefineKind(kind);
    if (!config && !read.has(kind, "$default")) {
      return [
        {
          kind: "diagnostic",
          from: kindNode.from,
          to: kindNode.to,
          code: DEFINE_KIND_CODE,
          severity: DiagnosticSeverity.Error,
          message: `\`${kind}\` is not a builtin kind or a type declared with \`define ${kind} { … }\`.`,
        },
      ];
    }
    const parentNode = defineParentNode(node);
    const parent = parentNode?.text().trim();
    if (!parentNode || !parent || OWN_KEYWORD_KINDS.has(parent)) return [];
    const begin = findChildByName(node, "LuauDefine_begin");
    if (begin && getDescendent("LuauDefineUnreadHeader", begin)) return [];
    const self = parent === getDescendent("LuauDefineName", defineHeader(node) ?? node)?.text().trim();
    if (config ? hasParentOfKind(read, kind, parent, !self) : !self && read.has(kind, parent)) return [];
    return [
      {
        kind: "diagnostic",
        from: parentNode.from,
        to: parentNode.to,
        code: DEFINE_PARENT_CODE,
        severity: DiagnosticSeverity.Error,
        message: self
          ? `\`${kind}.${parent}\` is never its own parent. Remove \`as ${parent}\`: \`define ${kind}.${parent} { … }\` already extends an earlier \`${kind}.${parent}\`.`
          : config || parent === kind || !(read.has(parent, "$default") || read.get(TYPES_OF_NAME, parent).length > 0)
          ? `No ${kind} is named \`${parent}\`. The \`as\` parent of \`define ${kind}.NAME as PARENT { … }\` is declared as \`define ${kind}.PARENT { … }\`.`
          : `\`${parent}\` is not a kind of \`${kind}\`. A define's \`as\` parent is of the kind before its name: \`define ${kind}.NAME as PARENT { … }\`.`,
      },
    ];
  },
};
