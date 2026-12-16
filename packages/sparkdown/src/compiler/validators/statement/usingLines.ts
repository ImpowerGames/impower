import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { usingLineMessage } from "../../utils/clauseWordKind";
import { readSourceDirective } from "../../utils/readDirective";
import type { NodeView, Outcome, StatementValidator } from "../contracts";
import { viewReader } from "../viewReader";

export const USING_LINE_CODE = "using-line";

export const USING_LINES: StatementValidator<NodeView> = {
  name: "using-lines",
  items: { nodes: ["ImageCommand"] },
  check(node, read) {
    const directive = readSourceDirective(node, viewReader(node));
    if (directive?.kind !== "load" && directive?.kind !== "cutscene") return [];
    const control = directive.kind === "load" ? "load" : "play";
    return directive.clauses
      .flatMap(({ word, value }) => (word.text === "with" && value ? [{ word, value }] : []))
      .map(
        ({ word, value }): Outcome => ({
          kind: "diagnostic",
          from: word.from,
          to: word.to,
          code: USING_LINE_CODE,
          severity: DiagnosticSeverity.Error,
          message: {
            kind: "markdown",
            value: usingLineMessage(control, read.has("transition", value.text) ? value.text : undefined),
          },
        }),
      );
  },
};
