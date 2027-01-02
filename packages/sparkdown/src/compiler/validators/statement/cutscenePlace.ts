import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { CUTSCENE_LAYOUT } from "../../syntax/slotLists";
import type { NodeView, StatementValidator } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { CUTSCENE_HOLDS_IMAGE } from "../tables/layoutTrees";
import diagnostics from "./cutscenePlace.diagnostics.ts";

export const CUTSCENE_PLACE: StatementValidator<NodeView> = {
  name: "cutscene-place",
  items: { nodes: ["LuauLayout"] },
  check(node, read) {
    const name = node.parent ? undefined : getDescendent("LuauDefineName", node);
    if (name?.text().trim() !== CUTSCENE_LAYOUT || read.get(CUTSCENE_HOLDS_IMAGE, CUTSCENE_LAYOUT)) return [];
    return [validationDiagnostic(report(diagnostics["cutscene-without-image"]), name.from, name.to)];
  },
};
