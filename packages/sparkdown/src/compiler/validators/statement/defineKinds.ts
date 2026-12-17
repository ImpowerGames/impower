import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { defineKindNode, defineParentNode, isConfigDefineKind, OWN_KEYWORD_KINDS } from "../../utils/defineParts";
import type { NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { KIND_REACHED, TYPES_OF_NAME } from "../tables/defineKinds";

export const DEFINE_KIND_CODE = "define-kind";

export const DEFINE_PARENT_CODE = "define-parent";

const hasParentOfKind = (read: ProjectReadView, kind: string, parent: string): boolean =>
  read.has(kind, parent) ||
  read.get(TYPES_OF_NAME, parent).some((type) => type === kind || read.get(KIND_REACHED, [type, kind]) === true);

export const DEFINE_KINDS: StatementValidator<NodeView> = {
  name: "define-kinds",
  items: { nodes: ["LuauDefine"] },
  check(node, read) {
    const kindNode = defineKindNode(node);
    const kind = kindNode?.text().trim();
    if (!kindNode || !kind || OWN_KEYWORD_KINDS.has(kind)) return [];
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
    if (config ? hasParentOfKind(read, kind, parent) : read.has(kind, parent)) return [];
    return [
      {
        kind: "diagnostic",
        from: parentNode.from,
        to: parentNode.to,
        code: DEFINE_PARENT_CODE,
        severity: DiagnosticSeverity.Error,
        message: `No ${kind} is named \`${parent}\`. The \`as\` parent of \`define ${kind}.NAME as PARENT { … }\` is declared as \`define ${kind}.PARENT { … }\`.`,
      },
    ];
  },
};
