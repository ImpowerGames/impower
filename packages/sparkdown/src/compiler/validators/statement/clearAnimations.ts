import { report } from "../../diagnostics/defineDiagnostics.ts";
import { usingRefusalOf } from "../../syntax/directives";
import diagnostics from "../../syntax/directives.diagnostics.ts";
import { readSourceDirective } from "../../syntax/directives";
import type { NodeView, Outcome, StatementValidator } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { viewReader } from "../viewReader";

export const CLEAR_ANIMATIONS: StatementValidator<NodeView> = {
  name: "clear-animations",
  items: { nodes: ["ImageCommand"] },
  check(node, read) {
    const directive = readSourceDirective(node, viewReader(node));
    if (!directive || usingRefusalOf(directive) !== "clear") return [];
    return directive.clauses.flatMap(({ word, value }): Outcome[] =>
      word.text === "with" && value && read.has("animation", value.text)
        ? [validationDiagnostic(report(diagnostics["clear-animation"], { name: value.text }), value.from, value.to)]
        : [],
    );
  },
};
