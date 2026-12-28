import { readSourceDirective, usingLineReport } from "../../syntax/directives";
import type { NodeView, StatementValidator } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { viewReader } from "../viewReader";

export const USING_LINES: StatementValidator<NodeView> = {
  name: "using-lines",
  items: { nodes: ["ImageCommand"] },
  check(node, read) {
    const directive = readSourceDirective(node, viewReader(node));
    if (directive?.kind !== "load" && directive?.kind !== "cutscene") return [];
    const control = directive.kind === "load" ? "load" : "play";
    return directive.clauses
      .flatMap(({ word, value }) => (word.text === "with" && value ? [{ word, value }] : []))
      .map(({ word, value }) =>
        validationDiagnostic(usingLineReport(control, read.has("transition", value.text) ? value.text : undefined), word.from, word.to),
      );
  },
};
