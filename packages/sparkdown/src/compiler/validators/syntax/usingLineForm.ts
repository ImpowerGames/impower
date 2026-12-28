import { readSourceDirective, usingLineReport } from "../../syntax/directives";
import type { NodeRule } from "../contracts";
import { viewReader } from "../viewReader";
import { validationDiagnostic } from "./validationOutcome";

export const USING_LINE_FORM: NodeRule = {
  name: "usingLineForm",
  nodes: ["ImageCommand"],
  check(node) {
    const directive = readSourceDirective(node, viewReader(node));
    if (directive?.kind !== "load" && directive?.kind !== "cutscene") return [];
    const control = directive.kind === "load" ? "load" : "play";
    return directive.clauses
      .filter((clause) => clause.word.text === "with" && !clause.value)
      .map(({ word }) => validationDiagnostic(usingLineReport(control), word.from, word.to));
  },
};
