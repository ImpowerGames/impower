import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { LayoutVerb } from "../../../../language/sparkdown.layout-verbs";
import {
  DIRECTIVE_CLAUSE_WORDS,
  directiveValueKind,
  pictureNamesOf,
  readSourceDirective,
  type SourceDirective,
} from "../../syntax/directives";
import type { LocalSyntaxRule, Outcome } from "../contracts";
import { viewReader } from "../viewReader";

export const STRAY_CLAUSE_CODE = "stray-clause";

const PATH_ORDER =
  ". To open a layout inside another, write the outer one first and then `to`, as `[[open menu to settings]]`";

const openHint = (target: string, word: string): string =>
  word === "in"
    ? PATH_ORDER
    : `. To open a layout inside \`${target}\`, write \`to\` before its name: \`[[open ${target} to ${word}]]\``;

function layoutNameIssues({ control, target, names }: SourceDirective): Outcome[] {
  return names.flatMap((word, index): Outcome[] => {
    const named = directiveValueKind(word.text) === "name";
    if (!control || !target || names[index - 1]?.text === "in" || (!named && !pictureNamesOf(word.text))) return [];
    const hint =
      control.text !== LayoutVerb.open
        ? `: \`${control.text}\` takes one layout.`
        : named
          ? openHint(target.text, word.text)
          : ".";
    return [
      {
        kind: "diagnostic",
        from: word.from,
        to: word.to,
        code: STRAY_CLAUSE_CODE,
        severity: DiagnosticSeverity.Error,
        message: { kind: "markdown", value: `\`${word.text}\` is not a clause${hint}` },
      },
    ];
  });
}

export const strayClauseIssues = (directive: SourceDirective): Outcome[] => {
  const outcomes: Outcome[] = directive.kind === "layout" ? layoutNameIssues(directive) : [];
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
};

export const STRAY_CLAUSES: LocalSyntaxRule = {
  name: "strayClauses",
  nodes: ["ImageCommand", "AudioCommand"],
  check(node) {
    const directive = readSourceDirective(node, viewReader(node));
    return !directive || directive.kind === "cutscene" ? [] : strayClauseIssues(directive);
  },
};
