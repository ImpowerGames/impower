import { LayoutVerb } from "../../../../language/sparkdown.layout-verbs";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { readSourceDirective } from "../../syntax/directives";
import type { NodeRule } from "../contracts";
import { viewReader } from "../viewReader";
import diagnostics from "./unnamedClear.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

export const UNNAMED_CLEAR: NodeRule = {
  name: "unnamedClear",
  nodes: ["ImageCommand"],
  check(node) {
    const directive = readSourceDirective(node, viewReader(node));
    const control = directive?.control;
    if (directive?.kind !== "layout" || control?.text !== LayoutVerb.clear || directive.target) return [];
    return [validationDiagnostic(report(diagnostics["unnamed-clear"]), control.from, control.to)];
  },
};
