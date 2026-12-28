import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { isBuiltinMorphName, morphClauseOf } from "../../syntax/directives";
import { readSourceDirective } from "../../syntax/directives";
import directiveDiagnostics from "../../syntax/directives.diagnostics.ts";
import type { NodeRule } from "../contracts";
import { viewReader } from "../viewReader";
import diagnostics from "./morphClauseForm.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

function clauseReport(value: string | undefined): Reported {
  if (value === undefined) return report(diagnostics["unnamed-morph-clause"]);
  return value === "=" ? report(diagnostics["equals-in-morph-clause"]) : report(directiveDiagnostics["morph-clause-unknown"], { name: value });
}

export const MORPH_CLAUSE_FORM: NodeRule = {
  name: "morphClauseForm",
  nodes: ["ImageCommand"],
  check(node) {
    const directive = readSourceDirective(node, viewReader(node));
    const clause = directive ? morphClauseOf(directive) : undefined;
    if (!clause) return [];
    const value = clause.value;
    if (value && value.text !== "=" && !isBuiltinMorphName(value.text)) return [];
    const at = value ?? clause.keyword;
    return [validationDiagnostic(clauseReport(value?.text), at.from, at.to)];
  },
};
