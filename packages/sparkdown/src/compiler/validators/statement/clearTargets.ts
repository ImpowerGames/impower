import { LayoutVerb } from "../../../../language/sparkdown.layout-verbs";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { readSourceDirective } from "../../syntax/directives";
import type { NodeView, StatementValidator } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { CLEARS_NO_STREAM } from "../tables/layoutTrees";
import { viewReader } from "../viewReader";
import diagnostics from "./clearTargets.diagnostics.ts";

const TEXT_STREAM = "textstream";

export const CLEAR_TARGETS: StatementValidator<NodeView> = {
  name: "clear-targets",
  items: { nodes: ["ImageCommand"] },
  check(node, read) {
    const directive = readSourceDirective(node, viewReader(node));
    const target = directive?.target;
    if (directive?.kind !== "layout" || directive.control?.text !== LayoutVerb.clear || !target) return [];
    if (target.text === TEXT_STREAM || !read.get(CLEARS_NO_STREAM, target.text)) return [];
    return [validationDiagnostic(report(diagnostics["clear-target"], { layout: target.text }), target.from, target.to)];
  },
};
