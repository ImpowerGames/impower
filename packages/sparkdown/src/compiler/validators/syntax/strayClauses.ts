import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { LayoutVerb } from "../../../../language/sparkdown.layout-verbs";
import {
  DIRECTIVE_CLAUSE_WORDS,
  directiveValueKind,
  pictureNamesOf,
  readSourceDirective,
  type SourceDirective,
} from "../../syntax/directives";
import type { NodeRule, Outcome } from "../contracts";
import { viewReader } from "../viewReader";
import diagnostics from "./strayClauses.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

interface LastClause {
  text: string;
  takesValue: boolean;
}

function layoutNameReport(control: string, layout: string, word: string, named: boolean): Reported {
  if (control !== LayoutVerb.open) return report(diagnostics["second-layout-name"], { word, control });
  if (!named) return report(diagnostics["unknown-clause"], { word });
  return word === "in" ? report(diagnostics["in-between-layouts"]) : report(diagnostics["missing-to-between-layouts"], { word, layout });
}

function clauseReport(word: string, isRead: boolean, last: LastClause | undefined): Reported {
  if (!isRead) return report(diagnostics["unread-clause-text"], { text: word });
  if (!last) return report(diagnostics["unknown-clause"], { word });
  if (last.text === "morph") return report(diagnostics["second-morph-name"], { word });
  return report(diagnostics[last.takesValue ? "second-clause-value" : "value-after-bare-clause"], { word, clause: last.text });
}

function layoutNameIssues({ control, target, names }: SourceDirective): Outcome[] {
  return names.flatMap((word, index): Outcome[] => {
    const named = directiveValueKind(word.text) === "name";
    if (!control || !target || names[index - 1]?.text === "in" || (!named && !pictureNamesOf(word.text))) return [];
    return [validationDiagnostic(layoutNameReport(control.text, target.text, word.text, named), word.from, word.to)];
  });
}

export const STRAY_CLAUSES: NodeRule = {
  name: "strayClauses",
  nodes: ["ImageCommand", "AudioCommand"],
  check(node) {
    const directive = readSourceDirective(node, viewReader(node));
    if (!directive || directive.kind === "cutscene") return [];
    const outcomes: Outcome[] = directive.kind === "layout" ? layoutNameIssues(directive) : [];
    let last: LastClause | undefined;
    for (const clause of directive.clauses) {
      const word = clause.word;
      if (DIRECTIVE_CLAUSE_WORDS.includes(word.text)) {
        last = { text: word.text, takesValue: clause.takesValue };
        continue;
      }
      const kind = directiveValueKind(word.text);
      if (last && !last.takesValue && (kind === "time" || kind === "number")) continue;
      outcomes.push(validationDiagnostic(clauseReport(word.text, kind !== "other", last), word.from, word.to));
    }
    return outcomes;
  },
};
