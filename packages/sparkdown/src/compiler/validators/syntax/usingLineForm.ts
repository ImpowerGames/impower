import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { usingLineMessage } from "../../syntax/directives";
import { readSourceDirective } from "../../syntax/directives";
import type { LocalSyntaxRule, Outcome } from "../contracts";
import { viewReader } from "../viewReader";

export const USING_LINE_FORM_CODE = "using-line-form";

export const USING_LINE_FORM: LocalSyntaxRule = {
  name: "usingLineForm",
  nodes: ["ImageCommand"],
  check(node) {
    const directive = readSourceDirective(node, viewReader(node));
    if (directive?.kind !== "load" && directive?.kind !== "cutscene") return [];
    const control = directive.kind === "load" ? "load" : "play";
    return directive.clauses
      .filter((clause) => clause.word.text === "with" && !clause.value)
      .map(
        ({ word }): Outcome => ({
          kind: "diagnostic",
          from: word.from,
          to: word.to,
          code: USING_LINE_FORM_CODE,
          severity: DiagnosticSeverity.Error,
          message: { kind: "markdown", value: usingLineMessage(control) },
        }),
      );
  },
};
