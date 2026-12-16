import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { animationOnClearMessage, usingRefusalOf } from "../../utils/clauseWordKind";
import { readSourceDirective } from "../../utils/readDirective";
import type { NodeView, Outcome, StatementValidator } from "../contracts";
import { viewReader } from "../viewReader";

export const CLEAR_ANIMATION_CODE = "clear-animation";

export const CLEAR_ANIMATIONS: StatementValidator<NodeView> = {
  name: "clear-animations",
  items: { nodes: ["ImageCommand"] },
  check(node, read) {
    const directive = readSourceDirective(node, viewReader(node));
    if (!directive || usingRefusalOf(directive) !== "clear") return [];
    return directive.clauses.flatMap(({ word, value }): Outcome[] =>
      word.text === "with" && value && read.has("animation", value.text)
        ? [
            {
              kind: "diagnostic",
              from: value.from,
              to: value.to,
              code: CLEAR_ANIMATION_CODE,
              severity: DiagnosticSeverity.Error,
              message: { kind: "markdown", value: animationOnClearMessage(value.text) },
            },
          ]
        : [],
    );
  },
};
