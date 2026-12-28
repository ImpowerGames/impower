import { report } from "../../diagnostics/defineDiagnostics.ts";
import { firstDescendant } from "../../syntax/cstTraversal";
import { BUILT_IN_LINE_KINDS } from "../../syntax/entryTemplates";
import { nodeNameSet } from "../../syntax/ruleNames";
import { openDirective } from "../../syntax/slotLists";
import { OWN_LAYOUTS } from "../../syntax/variantLayouts";
import type { GroupOutcome, GroupValidator, NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { LINE_TARGET } from "../inputTables";
import { LAYOUT_VARIANT_CLAIMS } from "../project/layoutChecks";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { LAYOUT_LIST_CYCLE, LAYOUT_PATHS_TO } from "../tables/slotLists";
import diagnostics from "./slotLists.diagnostics.ts";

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
    return [validationDiagnostic(report(diagnostics["slot-cycle"], { layout, chain }), node.from, node.to)];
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
    if (!showsText(layout, read)) return [];
    const paths = read.get(LAYOUT_PATHS_TO, layout);
    const [first] = paths;
    if (!first || paths.length < 2 || paths.some((path) => path.slice(0, -1).includes(TEXT_BOX))) return [];
    const places = paths.map((path) => path.slice(0, -1).join(" to "));
    const listed = report(diagnostics[layout === MENU_LAYOUT ? "slot-kind-of-menu" : "slot-kind"], {
      layout,
      paths: places.slice(0, -1).map((path) => `\`${path}\``).join(", "),
      path_last: places.at(-1)!,
      directive: openDirective(first),
    });
    return entries.map(({ from, to }, fact): GroupOutcome => ({ ...validationDiagnostic(listed, from, to), fact }));
  },
};
