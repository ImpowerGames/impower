import { LayoutVerb } from "../../../../language/sparkdown.layout-verbs";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { readSourceDirective } from "../../utils/readDirective";
import type { LocalSyntaxRule } from "../contracts";
import { viewReader } from "../viewReader";

export const UNNAMED_CLEAR_CODE = "unnamed-clear";

export const UNNAMED_CLEAR: LocalSyntaxRule = {
  name: "unnamedClear",
  nodes: ["ImageCommand"],
  check(node) {
    const directive = readSourceDirective(node, viewReader(node));
    const control = directive?.control;
    if (directive?.kind !== "layout" || control?.text !== LayoutVerb.clear || directive.target) return [];
    return [
      {
        kind: "diagnostic",
        from: control.from,
        to: control.to,
        code: UNNAMED_CLEAR_CODE,
        severity: DiagnosticSeverity.Warning,
        message: { kind: "markdown", value: "Incomplete `clear`: name the layout to clear\n> e.g. `[[clear textstream]]`" },
      },
    ];
  },
};
