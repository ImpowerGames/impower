import { firstDescendant } from "../../syntax/cstTraversal";
import { BUILT_IN_LINE_KINDS } from "../../syntax/entryTemplates";
import { nodeNameSet } from "../../syntax/ruleNames";
import { openDirective } from "../../syntax/slotLists";
import { OWN_LAYOUTS } from "../../syntax/variantLayouts";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { GroupOutcome, GroupValidator, NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { LINE_TARGET } from "../inputTables";
import { LAYOUT_VARIANT_CLAIMS } from "../project/layoutChecks";
import { LAYOUT_LIST_CYCLE, LAYOUT_PATHS_TO, LAYOUT_SCREEN } from "../tables/slotLists";

export const SLOT_CYCLE_CODE = "slot-cycle";

export const SLOT_KIND_CODE = "slot-kind";

const TEXT_BOX = "textbox";

const MENU_LAYOUT = "choices";

const DECLARED_NAME = nodeNameSet(["LuauDefineName"]);

export interface SlotEntry {
  from: number;
  to: number;
}

const layoutAround = (node: NodeView): string | undefined => {
  let at = node.parent;
  while (at && at.name !== "LuauLayout") at = at.parent;
  return at ? firstDescendant(at, DECLARED_NAME)?.text() : undefined;
};

export const SLOT_CYCLES: StatementValidator<NodeView, SlotEntry> = {
  name: "slot-cycles",
  items: { nodes: ["LuauSparkleSlotLayoutName"] },
  check(node, read, emit) {
    emit(node.text(), { from: node.from, to: node.to });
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

const showsText = (layout: string, read: ProjectReadView): boolean =>
  !OWN_LAYOUTS.has(layout) &&
  (layout === MENU_LAYOUT ||
    BUILT_IN_LINE_KINDS.includes(layout) ||
    read.get(LINE_TARGET, layout) ||
    read.get(LAYOUT_VARIANT_CLAIMS, layout).length > 0);

export const SLOT_KINDS: GroupValidator<SlotEntry> = {
  name: "slot-kinds",
  facts: SLOT_CYCLES,
  check(layout, entries, read) {
    if (!showsText(layout, read) || read.get(LAYOUT_SCREEN, layout)) return [];
    const paths = read.get(LAYOUT_PATHS_TO, layout);
    const [first] = paths;
    if (!first || paths.length < 2 || paths.some((path) => path.slice(0, -1).includes(TEXT_BOX))) return [];
    const places = paths.map((path) => `\`${path.slice(0, -1).join(" to ")}\``);
    const listed = `\`${layout}\` is listed in ${places.slice(0, -1).join(", ")} and ${places.at(-1)}`;
    const text = layout === MENU_LAYOUT ? "a menu" : "a line";
    const value = `${listed}, so ${text} cannot tell which to open: list it in one, or open the one you want first, as \`${openDirective(first)}\``;
    return entries.map(
      ({ from, to }, fact): GroupOutcome => ({
        kind: "diagnostic",
        fact,
        from,
        to,
        code: SLOT_KIND_CODE,
        severity: DiagnosticSeverity.Warning,
        message: { kind: "markdown", value },
      }),
    );
  },
};
