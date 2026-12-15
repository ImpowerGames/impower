import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { DIRECTIVE_CLAUSE_WORDS, directiveValueKind, readSourceDirective } from "../../utils/readDirective";
import type { LocalSyntaxRule, Outcome } from "../contracts";
import { viewReader } from "../viewReader";

export const STRAY_CLAUSE_CODE = "stray-clause";

export const STRAY_CLAUSES: LocalSyntaxRule = {
  name: "strayClauses",
  nodes: ["ImageCommand", "AudioCommand"],
  check(node) {
    const directive = readSourceDirective(node, viewReader(node));
    if (!directive || directive.kind === "cutscene") return [];
    const outcomes: Outcome[] = [];
    let last: { text: string; takesValue: boolean } | undefined;
    for (const clause of directive.clauses) {
      const word = clause.word;
      if (DIRECTIVE_CLAUSE_WORDS.includes(word.text)) {
        last = { text: word.text, takesValue: clause.takesValue };
        continue;
      }
      const kind = directiveValueKind(word.text);
      if (last && !last.takesValue && (kind === "time" || kind === "number")) continue;
      const message =
        kind === "other"
          ? `\`${word.text}\` is not part of a clause.`
          : last?.text === "morph"
            ? `\`${word.text}\` is not a clause: \`morph\` takes one morph name, such as \`morph talk_gritted\`.`
            : last?.takesValue
              ? `\`${word.text}\` is not a clause: \`${last.text}\` takes one value.`
              : last !== undefined
                ? `\`${word.text}\` is not a clause, and \`${last.text}\` takes no value.`
                : `\`${word.text}\` is not a clause.`;
      outcomes.push({
        kind: "diagnostic",
        from: word.from,
        to: word.to,
        code: STRAY_CLAUSE_CODE,
        severity: DiagnosticSeverity.Error,
        message: { kind: "markdown", value: message },
      });
    }
    return outcomes;
  },
};
