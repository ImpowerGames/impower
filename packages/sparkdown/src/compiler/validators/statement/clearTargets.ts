import { LayoutVerb } from "../../../../language/sparkdown.layout-verbs";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { readSourceDirective } from "../../utils/readDirective";
import type { NodeView, StatementValidator } from "../contracts";
import { CLEARS_NO_STREAM } from "../tables/layoutTrees";
import { viewReader } from "../viewReader";

export const CLEAR_TARGET_CODE = "clear-target";

const TEXT_STREAM = "textstream";

export const CLEAR_TARGETS: StatementValidator<NodeView> = {
  name: "clear-targets",
  items: { nodes: ["ImageCommand"] },
  check(node, read) {
    const directive = readSourceDirective(node, viewReader(node));
    const target = directive?.target;
    if (directive?.kind !== "layout" || directive.control?.text !== LayoutVerb.clear || !target) return [];
    if (target.text === TEXT_STREAM || !read.get(CLEARS_NO_STREAM, target.text)) return [];
    return [
      {
        kind: "diagnostic",
        from: target.from,
        to: target.to,
        code: CLEAR_TARGET_CODE,
        severity: DiagnosticSeverity.Warning,
        message: { kind: "markdown", value: `\`${target.text}\` has no stream to clear.` },
      },
    ];
  },
};
