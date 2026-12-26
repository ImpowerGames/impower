import { firstDescendant } from "../../syntax/cstTraversal";
import { nodeNameSet } from "../../syntax/ruleNames";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { NodeView, StatementValidator } from "../contracts";
import { LAYOUT_LIST_CYCLE } from "../tables/slotLists";

export const SLOT_CYCLE_CODE = "slot-cycle";

const DECLARED_NAME = nodeNameSet(["LuauDefineName"]);

const layoutAround = (node: NodeView): string | undefined => {
  let at = node.parent;
  while (at && at.name !== "LuauLayout") at = at.parent;
  return at ? firstDescendant(at, DECLARED_NAME)?.text() : undefined;
};

export const SLOT_CYCLES: StatementValidator<NodeView> = {
  name: "slot-cycles",
  items: { nodes: ["LuauSparkleSlotLayoutName"] },
  check(node, read) {
    const layout = layoutAround(node);
    const cycle = layout && read.get(LAYOUT_LIST_CYCLE, [layout, node.text()]);
    if (!cycle) return [];
    const lists = cycle.slice(1).map((entry, index) => `\`${cycle[index]}\` lists \`${entry}\``);
    const chain = [lists[0], ...cycle.slice(2).map((entry) => `which lists \`${entry}\``)].join(", ");
    return [
      {
        kind: "diagnostic",
        from: node.from,
        to: node.to,
        code: SLOT_CYCLE_CODE,
        severity: DiagnosticSeverity.Warning,
        message: { kind: "markdown", value: `\`${layout}\` cannot show inside itself: ${chain}` },
      },
    ];
  },
};
