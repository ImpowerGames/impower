import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { ancestorMatching } from "../../syntax/cstTraversal";
import { configDefineKind } from "../../syntax/defineSyntax";
import type { NodeView, StatementValidator } from "../contracts";
import { VIEW_NAMED } from "../tables/viewElements";
import { viewReader } from "../viewReader";

export const STREAM_VIEW_CODE = "stream-view";

const STREAM_NODES = new Set(["LuauDefine"]);

export const STREAM_VIEWS: StatementValidator<NodeView> = {
  name: "stream-views",
  items: { nodes: [...STREAM_NODES] },
  check(node, read) {
    if (ancestorMatching(node, STREAM_NODES, Infinity)) return [];
    if (node.name === "LuauDefine" && configDefineKind(node, viewReader(node)) !== "stream") return [];
    const nameNode = getDescendent("LuauDefineName", node);
    const name = nameNode?.text().trim();
    if (!nameNode || !name || read.get(VIEW_NAMED, name)) return [];
    return [
      {
        kind: "diagnostic",
        from: nameNode.from,
        to: nameNode.to,
        code: STREAM_VIEW_CODE,
        severity: DiagnosticSeverity.Warning,
        message: { kind: "markdown", value: `No view is named \`${name}\`.` },
      },
    ];
  },
};
