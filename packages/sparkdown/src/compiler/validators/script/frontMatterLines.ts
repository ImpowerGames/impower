import { startsFrontMatterField, TRAILING_FRONT_MATTER_COMMENT } from "../../syntax/frontMatterSyntax";
import { lineTextSpan } from "../../syntax/luauTreeHelpers";
import { findExplicitChild } from "../../syntax/ruleNames";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";

const HOLDS_LINES: ReadonlySet<string> = new Set(["FrontMatter_content", "FrontMatterField", "FrontMatterField_content"]);
const EQUALS_FIELD = /^([^{}:=]*[^{}:=\s])\s*=\s*(\S.*)$/;
const QUOTED = /^"([^"]*)"$/;

function unreadLines(node: NodeView, found: NodeView[] = []): NodeView[] {
  for (const child of node.children()) {
    if (HOLDS_LINES.has(child.name)) unreadLines(child, found);
    else if (child.name === "Unknown" && child.text().trim()) found.push(child);
    else if (child.name === "FrontMatterField_begin" && !startsFrontMatterField(child.text())) found.push(child);
  }
  return found;
}

function unreadLineMessage(line: string): string {
  const equals = EQUALS_FIELD.exec(line);
  const correction = equals ? ` Write \`${equals[1]}: ${equals[2]!.replace(QUOTED, "$1")}\`.` : "";
  return `Expected a front matter field, got \`${line}\`. A field is written \`keyword: value\` from the start of its line, and its keyword has no \`{\`, \`}\` or \`=\`.${correction}`;
}

export const FRONT_MATTER_LINES: ScriptRule = {
  name: "frontMatterLines",
  check(statements, _script, { read }) {
    const outcomes: Outcome[] = [];
    for (const frontMatter of statements) {
      if (frontMatter.name !== "FrontMatter" || !findExplicitChild(frontMatter, "FrontMatter_end")) continue;
      for (const node of unreadLines(frontMatter)) {
        const line = lineTextSpan(node.from, frontMatter.to, { read });
        if (!line) continue;
        const text = line.text.replace(TRAILING_FRONT_MATTER_COMMENT, "");
        outcomes.push(validationDiagnostic(unreadLineMessage(text), line.from, line.from + text.length, DiagnosticSeverity.Error));
      }
    }
    return outcomes;
  },
};
