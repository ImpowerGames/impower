import { MORPH_PICK_NONE } from "../../../morph/types";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { morphClauseOf } from "../../utils/morphClause";
import { readSourceDirective } from "../../utils/readDirective";
import type { LocalSyntaxRule } from "../contracts";
import { viewReader } from "../viewReader";

export const MORPH_CLAUSE_FORM_CODE = "morph-clause-form";

export const MORPH_CLAUSE_FORM: LocalSyntaxRule = {
  name: "morphClauseForm",
  nodes: ["ImageCommand"],
  check(node) {
    const directive = readSourceDirective(node, viewReader(node));
    const clause = directive ? morphClauseOf(directive) : undefined;
    if (!clause) return [];
    const value = clause.value;
    if (value && value.text !== "=") return [];
    const at = value ?? clause.keyword;
    return [
      {
        kind: "diagnostic",
        from: at.from,
        to: at.to,
        code: MORPH_CLAUSE_FORM_CODE,
        severity: DiagnosticSeverity.Error,
        message: {
          kind: "markdown",
          value: value
            ? "Write the morph's name right after `morph`, with no `=`: `morph talk_gritted`."
            : `\`morph\` needs the name of a speech morph, or \`${MORPH_PICK_NONE}\` to play none: \`morph talk\`.`,
        },
      },
    ];
  },
};
