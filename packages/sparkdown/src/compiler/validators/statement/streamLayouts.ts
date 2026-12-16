import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { ancestorMatching } from "../../utils/ancestorMatching";
import { configDefineKind } from "../../utils/defineParts";
import type { NodeView, StatementValidator } from "../contracts";
import { LAYOUT_NAMED } from "../tables/layoutElements";
import { viewReader } from "../viewReader";

export const STREAM_LAYOUT_CODE = "stream-layout";

const STREAM_NODES = new Set(["LuauStream", "LuauDefine"]);

export const STREAM_LAYOUTS: StatementValidator<NodeView> = {
  name: "stream-layouts",
  items: { nodes: [...STREAM_NODES] },
  check(node, read) {
    if (ancestorMatching(node, STREAM_NODES, Infinity)) return [];
    if (node.name === "LuauDefine" && configDefineKind(node, viewReader(node)) !== "stream") return [];
    const nameNode = getDescendent("LuauDefineName", node);
    const name = nameNode?.text().trim();
    if (!nameNode || !name || read.get(LAYOUT_NAMED, name)) return [];
    return [
      {
        kind: "diagnostic",
        from: nameNode.from,
        to: nameNode.to,
        code: STREAM_LAYOUT_CODE,
        severity: DiagnosticSeverity.Warning,
        message: { kind: "markdown", value: `No layout is named \`${name}\`.` },
      },
    ];
  },
};
