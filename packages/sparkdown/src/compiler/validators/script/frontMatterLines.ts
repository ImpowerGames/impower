import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { withoutClosedFrontMatterComments, withoutFrontMatterComment } from "../../syntax/codeComments";
import { frontMatterFieldParts, startsFrontMatterField } from "../../syntax/frontMatterSyntax";
import { lineTextSpan } from "../../syntax/luauTreeHelpers";
import { findExplicitChild } from "../../syntax/ruleNames";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import diagnostics from "./frontMatterLines.diagnostics.ts";

const HOLDS_LINES: ReadonlySet<string> = new Set(["FrontMatter_content", "FrontMatterField", "FrontMatterField_content"]);
const EQUALS_FIELD = /^([^{}:=]*[^{}:=\s])\s*=\s*(\S.*)$/;
type Read = (from: number, to: number) => string;

const QUOTED = /^"([^"]*)"$/;

function unreadLines(node: NodeView, read: Read, found: NodeView[] = []): NodeView[] {
  for (const child of node.children()) {
    if (child.name === "FrontMatterField") found.push(...frontMatterFieldParts(child, read).lines.flatMap(({ parts, isIndented }) => (isIndented || !parts[0]!.text().trim() ? [] : [parts[0]!])));
    if (HOLDS_LINES.has(child.name)) unreadLines(child, read, found);
    else if (child.name === "Unknown" && child.text().trim()) found.push(child);
    else if (child.name === "FrontMatterField_begin" && !startsFrontMatterField(child.text())) found.push(child);
  }
  return found;
}

function unreadLine(line: string): Reported {
  const equals = EQUALS_FIELD.exec(line);
  return equals
    ? report(diagnostics["equals-in-front-matter-field"], { line, keyword: equals[1]!, value: equals[2]!.replace(QUOTED, "$1") })
    : report(diagnostics["unread-front-matter-line"], { line });
}

export const FRONT_MATTER_LINES: ScriptRule = {
  name: "frontMatterLines",
  check(statements, _script, { read }) {
    const outcomes: Outcome[] = [];
    for (const frontMatter of statements) {
      if (frontMatter.name !== "FrontMatter" || !findExplicitChild(frontMatter, "FrontMatter_end")) continue;
      for (const node of unreadLines(frontMatter, read)) {
        const line = lineTextSpan(node.from, frontMatter.to, { read });
        if (!line) continue;
        const text = withoutFrontMatterComment(line.text);
        const from = text.length - text.trimStart().length;
        const written = withoutClosedFrontMatterComments(line.text.slice(from, text.length));
        outcomes.push(validationDiagnostic(unreadLine(written), line.from + from, line.from + text.length));
      }
    }
    return outcomes;
  },
};
