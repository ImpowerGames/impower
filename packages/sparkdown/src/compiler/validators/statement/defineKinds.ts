import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { defineKindNode, defineParentNode, isConfigDefineKind, OWN_KEYWORD_KINDS } from "../../utils/defineParts";
import type { NodeView, StatementValidator } from "../contracts";
import { KIND_REACHED, TYPES_OF_NAME } from "../tables/defineKinds";

export const DEFINE_PARENT_CODE = "define-parent";

type TableReader = Parameters<StatementValidator<NodeView>["check"]>[1];

const hasParentOfKind = (read: TableReader, kind: string, parent: string): boolean =>
  read.has(kind, parent) ||
  read.get(TYPES_OF_NAME, parent).some((type) => type === kind || read.get(KIND_REACHED, [type, kind]) === true);

export const DEFINE_KINDS: StatementValidator<NodeView> = {
  name: "define-kinds",
  items: { nodes: ["LuauDefine"] },
  check(node, read) {
    const parentNode = defineParentNode(node);
    const kind = defineKindNode(node)?.text().trim();
    const parent = parentNode?.text().trim();
    if (!parentNode || kind === undefined || parent === undefined) return [];
    if (OWN_KEYWORD_KINDS.has(kind) || OWN_KEYWORD_KINDS.has(parent)) return [];
    const config = isConfigDefineKind(kind);
    if (config ? hasParentOfKind(read, kind, parent) : read.get(KIND_REACHED, [parent, kind]) !== false) return [];
    return [
      {
        kind: "diagnostic",
        from: parentNode.from,
        to: parentNode.to,
        code: DEFINE_PARENT_CODE,
        severity: DiagnosticSeverity.Error,
        message: config
          ? `No ${kind} is named \`${parent}\`. The \`as\` parent of \`define ${kind}.NAME as PARENT { … }\` is declared as \`define ${kind}.PARENT { … }\`.`
          : `\`${parent}\` is not a kind of \`${kind}\`. A define's \`as\` parent is of the kind before its name: \`define ${kind}.NAME as PARENT { … }\`.`,
      },
    ];
  },
};
